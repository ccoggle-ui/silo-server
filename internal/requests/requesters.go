package requests

import (
	"cmp"
	"context"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/contentid"
	"github.com/Silo-Server/silo-server/internal/userstore"
)

const maxItemRequesters = 50

// RequesterRole identifies how a profile participated in requesting a title.
type RequesterRole string

const (
	RequesterRoleRequester RequesterRole = "requester"
	RequesterRoleFollower  RequesterRole = "follower"
)

// ItemIdentity identifies a library movie or series by its content ID and
// external provider IDs.
type ItemIdentity struct {
	ContentID string
	MediaType MediaType
	TMDBIDs   []int
	TVDBIDs   []int
	IMDbIDs   []string
}

// ItemRequestEntry is a deduplicated profile participation record returned by
// ListItemRequestEntries before profile metadata or privacy filtering.
type ItemRequestEntry struct {
	UserID    int
	ProfileID string
	Role      RequesterRole
	At        time.Time
}

// ItemRequester is one profile's resolved request or follow entry for a
// catalog title page, filtered by server visibility rules.
type ItemRequester struct {
	UserID    int
	ProfileID string
	Name      string
	Avatar    string
	IsViewer  bool
	Role      RequesterRole
	At        time.Time
}

type itemProviderIDReader interface {
	ItemProviderIDs(ctx context.Context, contentID string) (ItemIdentity, error)
}

func (id *ItemIdentity) addProviderID(provider, raw string) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return
	}
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case contentid.ProviderTMDB:
		if parsed, err := strconv.Atoi(catalog.NormalizeTMDBID(raw)); err == nil && parsed > 0 && !slices.Contains(id.TMDBIDs, parsed) {
			id.TMDBIDs = append(id.TMDBIDs, parsed)
		}
	case contentid.ProviderTVDB:
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 && !slices.Contains(id.TVDBIDs, parsed) {
			id.TVDBIDs = append(id.TVDBIDs, parsed)
		}
	case contentid.ProviderIMDB:
		lower := strings.ToLower(raw)
		if !slices.Contains(id.IMDbIDs, lower) {
			id.IMDbIDs = append(id.IMDbIDs, lower)
		}
	}
}

func normalizeItemIdentity(item ItemIdentity) (ItemIdentity, bool) {
	mediaType := MediaType(strings.ToLower(strings.TrimSpace(string(item.MediaType))))
	if mediaType != MediaTypeMovie && mediaType != MediaTypeSeries {
		return ItemIdentity{}, false
	}
	out := ItemIdentity{ContentID: strings.TrimSpace(item.ContentID), MediaType: mediaType}
	for _, id := range item.TMDBIDs {
		if id > 0 && !slices.Contains(out.TMDBIDs, id) {
			out.TMDBIDs = append(out.TMDBIDs, id)
		}
	}
	for _, id := range item.TVDBIDs {
		if id > 0 && !slices.Contains(out.TVDBIDs, id) {
			out.TVDBIDs = append(out.TVDBIDs, id)
		}
	}
	for _, id := range item.IMDbIDs {
		out.addProviderID(contentid.ProviderIMDB, id)
	}
	return out, true
}

func (id *ItemIdentity) merge(other ItemIdentity) {
	for _, v := range other.TMDBIDs {
		if v > 0 && !slices.Contains(id.TMDBIDs, v) {
			id.TMDBIDs = append(id.TMDBIDs, v)
		}
	}
	for _, v := range other.TVDBIDs {
		if v > 0 && !slices.Contains(id.TVDBIDs, v) {
			id.TVDBIDs = append(id.TVDBIDs, v)
		}
	}
	for _, v := range other.IMDbIDs {
		id.addProviderID(contentid.ProviderIMDB, v)
	}
}

// ListItemRequestEntries finds matching requests (all outcomes except declined
// and cancelled; failed requests still count because someone asked for the
// title) and their follow history for a movie or series, deduplicated per
// (user_id, profile_id) with requester beating follower and earliest timestamp
// kept, capped at maxItemRequesters. Non-movie/series items return empty.
//
// Matching inspects all known provider IDs read-only and skips TVDB/IMDb matches
// whose anchor provider IDs contradict the library item (never writing back
// AttachTMDBID).
func (s *Service) ListItemRequestEntries(ctx context.Context, item ItemIdentity) ([]ItemRequestEntry, error) {
	return s.listItemRequestEntries(ctx, item, maxItemRequesters)
}

func (s *Service) listItemRequestEntries(ctx context.Context, item ItemIdentity, limit int) ([]ItemRequestEntry, error) {
	if s == nil || s.store == nil {
		return nil, nil
	}
	normalized, ok := normalizeItemIdentity(item)
	if !ok {
		return nil, nil
	}
	if normalized.ContentID != "" {
		if reader, ok := s.presence.(itemProviderIDReader); ok {
			stored, err := reader.ItemProviderIDs(ctx, normalized.ContentID)
			if err != nil {
				return nil, err
			}
			if stored.MediaType != "" && stored.MediaType != MediaTypeMovie && stored.MediaType != MediaTypeSeries {
				return nil, nil
			}
			normalized.merge(stored)
		}
	}
	if len(normalized.TMDBIDs) == 0 && len(normalized.TVDBIDs) == 0 && len(normalized.IMDbIDs) == 0 {
		return nil, nil
	}

	candidates, err := s.store.ListRequestsByProviderIDs(ctx, normalized.MediaType, normalized.TMDBIDs, normalized.TVDBIDs, normalized.IMDbIDs)
	if err != nil {
		return nil, err
	}
	matched := filterMatchingRequests(normalized, candidates)
	if len(matched) == 0 {
		return nil, nil
	}

	reqIDs := make([]string, len(matched))
	for i, req := range matched {
		reqIDs[i] = req.ID
	}
	follows, err := s.store.ListRequestFollowHistory(ctx, reqIDs)
	if err != nil {
		return nil, err
	}

	type profileKey struct {
		userID    int
		profileID string
	}
	byProfile := make(map[profileKey]ItemRequestEntry, len(matched)+len(follows))
	addEntry := func(userID int, profileID string, role RequesterRole, at time.Time) {
		profileID = strings.TrimSpace(profileID)
		if userID <= 0 || profileID == "" {
			return
		}
		key := profileKey{userID: userID, profileID: profileID}
		prev, exists := byProfile[key]
		if !exists {
			byProfile[key] = ItemRequestEntry{UserID: userID, ProfileID: profileID, Role: role, At: at}
			return
		}
		if entryBeats(role, at, prev.Role, prev.At) {
			byProfile[key] = ItemRequestEntry{UserID: userID, ProfileID: profileID, Role: role, At: at}
		}
	}

	for _, req := range matched {
		addEntry(req.RequestedByUserID, req.RequestedByProfileID, RequesterRoleRequester, req.CreatedAt)
	}
	for _, follow := range follows {
		addEntry(follow.UserID, follow.ProfileID, RequesterRoleFollower, follow.CreatedAt)
	}

	entries := make([]ItemRequestEntry, 0, len(byProfile))
	for _, entry := range byProfile {
		entries = append(entries, entry)
	}
	slices.SortFunc(entries, func(a, b ItemRequestEntry) int {
		if r := cmp.Compare(roleRank(a.Role), roleRank(b.Role)); r != 0 {
			return r
		}
		if !a.At.Equal(b.At) {
			if a.At.Before(b.At) {
				return -1
			}
			return 1
		}
		return cmp.Or(cmp.Compare(a.UserID, b.UserID), strings.Compare(a.ProfileID, b.ProfileID))
	})
	if limit > 0 && len(entries) > limit {
		entries = entries[:limit]
	}
	return entries, nil
}

// ListItemRequesters returns the profiles that requested or followed a library
// movie or series, obeying server-wide requests_enabled, show_requesters, and
// acting-admin visibility rules. Deleted profiles are skipped, and profile
// stores are opened at most once per distinct account.
func (s *Service) ListItemRequesters(ctx context.Context, viewer Viewer, item ItemIdentity) ([]ItemRequester, error) {
	if s == nil || s.store == nil {
		return nil, nil
	}
	if _, ok := normalizeItemIdentity(item); !ok {
		return nil, nil
	}
	settings, err := s.store.GetSettings(ctx)
	if err != nil {
		return nil, err
	}
	if !settings.RequestsEnabled {
		return nil, nil
	}
	entries, err := s.listItemRequestEntries(ctx, item, 0)
	if err != nil {
		return nil, err
	}
	if !settings.ShowRequesters && !viewer.IsAdmin {
		filtered := entries[:0]
		for _, entry := range entries {
			if viewer.UserID > 0 && viewer.ProfileID != "" &&
				entry.UserID == viewer.UserID && entry.ProfileID == viewer.ProfileID {
				filtered = append(filtered, entry)
			}
		}
		entries = filtered
	}
	if len(entries) == 0 || s.profiles == nil {
		return nil, nil
	}

	profilesByUser := make(map[int]map[string]userstore.Profile)
	out := make([]ItemRequester, 0, len(entries))
	for _, entry := range entries {
		profiles, loaded := profilesByUser[entry.UserID]
		if !loaded {
			profiles = s.loadUserProfiles(ctx, entry.UserID)
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			profilesByUser[entry.UserID] = profiles
		}
		profile, exists := profiles[entry.ProfileID]
		if !exists {
			continue
		}
		name := strings.TrimSpace(profile.Name)
		if name == "" {
			continue
		}
		out = append(out, ItemRequester{
			UserID:    entry.UserID,
			ProfileID: entry.ProfileID,
			Name:      name,
			Avatar:    profile.Avatar,
			IsViewer:  viewer.UserID > 0 && viewer.ProfileID != "" && entry.UserID == viewer.UserID && entry.ProfileID == viewer.ProfileID,
			Role:      entry.Role,
			At:        entry.At,
		})
		if len(out) >= maxItemRequesters {
			break
		}
	}
	return out, nil
}

func (s *Service) loadUserProfiles(ctx context.Context, userID int) map[string]userstore.Profile {
	store, err := s.profiles.ForUser(ctx, userID)
	if err != nil {
		if ctx.Err() == nil {
			slog.WarnContext(ctx, "requests: failed to open user store for item requesters", "component", "requests", "user_id", userID, "error", err)
		}
		return nil
	}
	if store == nil {
		return nil
	}
	list, err := store.ListProfiles(ctx)
	if err != nil {
		if ctx.Err() == nil {
			slog.WarnContext(ctx, "requests: failed to list profiles for item requesters", "component", "requests", "user_id", userID, "error", err)
		}
		return nil
	}
	byID := make(map[string]userstore.Profile, len(list))
	for _, p := range list {
		byID[p.ID] = p
	}
	return byID
}

func filterMatchingRequests(item ItemIdentity, candidates []*Request) []*Request {
	if len(candidates) == 0 {
		return nil
	}
	itemIDs := map[string][]string{}
	for _, id := range item.TMDBIDs {
		itemIDs[contentid.ProviderTMDB] = append(itemIDs[contentid.ProviderTMDB], strconv.Itoa(id))
	}
	for _, id := range item.TVDBIDs {
		itemIDs[contentid.ProviderTVDB] = append(itemIDs[contentid.ProviderTVDB], strconv.Itoa(id))
	}
	for _, id := range item.IMDbIDs {
		itemIDs[contentid.ProviderIMDB] = append(itemIDs[contentid.ProviderIMDB], id)
	}

	out := make([]*Request, 0, len(candidates))
	for _, req := range candidates {
		if req == nil || req.MediaType != item.MediaType {
			continue
		}
		if req.Outcome == OutcomeDeclined || req.Outcome == OutcomeCancelled {
			continue
		}
		if slices.Contains(item.TMDBIDs, req.TMDBID) {
			out = append(out, req)
			continue
		}
		// Matched via TVDB or IMDb only: reject if the anchor provider IDs
		// contradict (e.g. two different movies sharing an IMDb cross-reference).
		reqIDs := map[string][]string{}
		if req.TMDBID > 0 {
			reqIDs[contentid.ProviderTMDB] = []string{strconv.Itoa(req.TMDBID)}
		}
		if req.TVDBID != nil && *req.TVDBID > 0 {
			reqIDs[contentid.ProviderTVDB] = []string{strconv.Itoa(*req.TVDBID)}
		}
		if imdb := strings.TrimSpace(req.IMDbID); imdb != "" {
			reqIDs[contentid.ProviderIMDB] = []string{strings.ToLower(imdb)}
		}
		if catalog.IdentityProviderIDSetsContradict(string(item.MediaType), reqIDs, itemIDs) {
			continue
		}
		out = append(out, req)
	}
	return out
}

func roleRank(role RequesterRole) int {
	if role == RequesterRoleRequester {
		return 0
	}
	return 1
}

func entryBeats(role RequesterRole, at time.Time, prevRole RequesterRole, prevAt time.Time) bool {
	if roleRank(role) != roleRank(prevRole) {
		return roleRank(role) < roleRank(prevRole)
	}
	return at.Before(prevAt)
}
