package requests

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/Silo-Server/silo-server/internal/userstore"
)

type requesterFakePresence struct {
	byContentID map[string]ItemIdentity
	attachCalls int
}

func (p *requesterFakePresence) Lookup(context.Context, MediaType, []PresenceCandidate) (map[int]PresenceMatch, error) {
	return nil, nil
}

func (p *requesterFakePresence) ItemProviderIDs(_ context.Context, contentID string) (ItemIdentity, error) {
	return p.byContentID[contentID], nil
}

func (p *requesterFakePresence) AttachTMDBID(context.Context, string, string, int) error {
	p.attachCalls++
	return nil
}

type requesterFakeStores struct {
	mu          sync.Mutex
	profiles    map[int][]userstore.Profile
	forUserCall map[int]int
	errForUser  map[int]error
}

func (s *requesterFakeStores) ForUser(_ context.Context, userID int) (userstore.UserStore, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.forUserCall == nil {
		s.forUserCall = map[int]int{}
	}
	s.forUserCall[userID]++
	if err := s.errForUser[userID]; err != nil {
		return nil, err
	}
	return requesterFakeStore{profiles: s.profiles[userID]}, nil
}

func (*requesterFakeStores) Close() error { return nil }

type requesterFakeStore struct {
	userstore.UserStore
	profiles []userstore.Profile
}

func (s requesterFakeStore) ListProfiles(context.Context) ([]userstore.Profile, error) {
	return s.profiles, nil
}

func TestListItemRequestEntriesMatchingOutcomesDedupAndCap(t *testing.T) {
	store := newFakeStore()
	store.settings.RequestsEnabled = true
	base := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)

	tvdb811 := 811
	tvdb999 := 999
	// Matching movie request (active/completed), followed by another profile,
	// plus a later failed request for the same title where the follower became
	// a requester, and declined/cancelled requests that must be ignored.
	store.requests["r-active"] = &Request{
		ID: "r-active", MediaType: MediaTypeMovie, TMDBID: 100, IMDbID: "tt0100",
		Status: StatusCompleted, Outcome: OutcomeActive,
		RequestedByUserID: 1, RequestedByProfileID: "p-alice", CreatedAt: base,
	}
	store.requests["r-failed-imdb"] = &Request{
		ID: "r-failed-imdb", MediaType: MediaTypeMovie, TMDBID: 100, IMDbID: "tt0100",
		Status: StatusApproved, Outcome: OutcomeFailed,
		RequestedByUserID: 2, RequestedByProfileID: "p-bob", CreatedAt: base.Add(2 * time.Hour),
	}
	// Contradicting movie: shares IMDb ID but carries a different TMDB ID -> must be ignored.
	store.requests["r-contradict"] = &Request{
		ID: "r-contradict", MediaType: MediaTypeMovie, TMDBID: 777, IMDbID: "tt0100",
		Status: StatusCompleted, Outcome: OutcomeActive,
		RequestedByUserID: 3, RequestedByProfileID: "p-wrong", CreatedAt: base.Add(3 * time.Hour),
	}
	store.requests["r-declined"] = &Request{
		ID: "r-declined", MediaType: MediaTypeMovie, TMDBID: 100,
		Status: StatusPending, Outcome: OutcomeDeclined,
		RequestedByUserID: 4, RequestedByProfileID: "p-declined", CreatedAt: base.Add(time.Minute),
	}
	store.requests["r-cancelled"] = &Request{
		ID: "r-cancelled", MediaType: MediaTypeMovie, TMDBID: 100,
		Status: StatusPending, Outcome: OutcomeCancelled,
		RequestedByUserID: 5, RequestedByProfileID: "p-cancelled", CreatedAt: base.Add(time.Minute),
	}
	store.follows = map[string]Follower{
		followKey(MediaTypeMovie, 100, 2, "p-bob", "r-active"):   {UserID: 2, ProfileID: "p-bob"},
		followKey(MediaTypeMovie, 100, 6, "p-carol", "r-active"): {UserID: 6, ProfileID: "p-carol"},
		// Notified follow kept as history: still returned!
		followKey(MediaTypeMovie, 100, 7, "p-dave", "r-active"): {UserID: 7, ProfileID: "p-dave"},
	}
	store.followFor = map[string]string{
		followKey(MediaTypeMovie, 100, 2, "p-bob", "r-active"):   "r-active",
		followKey(MediaTypeMovie, 100, 6, "p-carol", "r-active"): "r-active",
		followKey(MediaTypeMovie, 100, 7, "p-dave", "r-active"):  "r-active",
	}
	store.followCreatedAt = map[string]time.Time{
		followKey(MediaTypeMovie, 100, 2, "p-bob", "r-active"):   base.Add(30 * time.Minute),
		followKey(MediaTypeMovie, 100, 6, "p-carol", "r-active"): base.Add(45 * time.Minute),
		followKey(MediaTypeMovie, 100, 7, "p-dave", "r-active"):  base.Add(15 * time.Minute),
	}
	store.followNotifiedAt = map[string]time.Time{
		followKey(MediaTypeMovie, 100, 7, "p-dave", "r-active"): base.Add(time.Hour),
	}

	presence := &requesterFakePresence{
		byContentID: map[string]ItemIdentity{
			"movie:test": {
				ContentID: "movie:test", MediaType: MediaTypeMovie,
				TMDBIDs: []int{100}, IMDbIDs: []string{"tt0100"},
			},
			"series:test": {
				ContentID: "series:test", MediaType: MediaTypeSeries,
				TMDBIDs: []int{200}, TVDBIDs: []int{tvdb811},
			},
		},
	}
	svc := NewService(store, nil, presence)

	// Non-movie/series items always return empty.
	if got, err := svc.ListItemRequestEntries(t.Context(), ItemIdentity{ContentID: "audiobook:1", MediaType: MediaType("audiobook"), TMDBIDs: []int{100}}); err != nil || len(got) != 0 {
		t.Fatalf("audiobook entries = %+v, err = %v; want empty", got, err)
	}

	entries, err := svc.ListItemRequestEntries(t.Context(), ItemIdentity{ContentID: "movie:test", MediaType: MediaTypeMovie})
	if err != nil {
		t.Fatalf("ListItemRequestEntries movie: %v", err)
	}
	if presence.attachCalls != 0 {
		t.Fatalf("AttachTMDBID called %d times, want 0 (read-only)", presence.attachCalls)
	}
	// Expected order: requesters (Alice at base, Bob at base+2h beating his earlier follow),
	// then followers (Dave at base+15m, Carol at base+45m).
	want := []ItemRequestEntry{
		{UserID: 1, ProfileID: "p-alice", Role: RequesterRoleRequester, At: base},
		{UserID: 2, ProfileID: "p-bob", Role: RequesterRoleRequester, At: base.Add(2 * time.Hour)},
		{UserID: 7, ProfileID: "p-dave", Role: RequesterRoleFollower, At: base.Add(15 * time.Minute)},
		{UserID: 6, ProfileID: "p-carol", Role: RequesterRoleFollower, At: base.Add(45 * time.Minute)},
	}
	if len(entries) != len(want) {
		t.Fatalf("got %d entries %+v, want %d %+v", len(entries), entries, len(want), want)
	}
	for i := range want {
		if entries[i].UserID != want[i].UserID || entries[i].ProfileID != want[i].ProfileID || entries[i].Role != want[i].Role || !entries[i].At.Equal(want[i].At) {
			t.Fatalf("entry[%d] = %+v, want %+v", i, entries[i], want[i])
		}
	}

	// Series TVDB anchor: matching TVDB ID with different TMDB ID matches; different TVDB ID contradicts.
	store.requests["s-tvdb-match"] = &Request{
		ID: "s-tvdb-match", MediaType: MediaTypeSeries, TMDBID: 9999, TVDBID: &tvdb811,
		Status: StatusCompleted, Outcome: OutcomeActive,
		RequestedByUserID: 8, RequestedByProfileID: "p-tvdb", CreatedAt: base,
	}
	store.requests["s-tvdb-contradict"] = &Request{
		ID: "s-tvdb-contradict", MediaType: MediaTypeSeries, TMDBID: 9999, TVDBID: &tvdb999, IMDbID: "tt0200",
		Status: StatusCompleted, Outcome: OutcomeActive,
		RequestedByUserID: 9, RequestedByProfileID: "p-bad-tvdb", CreatedAt: base,
	}
	presence.byContentID["series:test"] = ItemIdentity{
		ContentID: "series:test", MediaType: MediaTypeSeries,
		TMDBIDs: []int{200}, TVDBIDs: []int{tvdb811}, IMDbIDs: []string{"tt0200"},
	}
	seriesEntries, err := svc.ListItemRequestEntries(t.Context(), ItemIdentity{ContentID: "series:test", MediaType: MediaTypeSeries})
	if err != nil {
		t.Fatalf("ListItemRequestEntries series: %v", err)
	}
	if len(seriesEntries) != 1 || seriesEntries[0].ProfileID != "p-tvdb" {
		t.Fatalf("series entries = %+v, want only p-tvdb", seriesEntries)
	}

	// Cap at 50 entries.
	for i := range 60 {
		id := fmt.Sprintf("r-cap-%02d", i)
		store.requests[id] = &Request{
			ID: id, MediaType: MediaTypeMovie, TMDBID: 555,
			Status: StatusCompleted, Outcome: OutcomeActive,
			RequestedByUserID: 100 + i, RequestedByProfileID: fmt.Sprintf("p-%02d", i),
			CreatedAt: base.Add(time.Duration(i) * time.Minute),
		}
	}
	capped, err := svc.ListItemRequestEntries(t.Context(), ItemIdentity{MediaType: MediaTypeMovie, TMDBIDs: []int{555}})
	if err != nil {
		t.Fatalf("capped ListItemRequestEntries: %v", err)
	}
	if len(capped) != maxItemRequesters {
		t.Fatalf("capped len = %d, want %d", len(capped), maxItemRequesters)
	}
}

func TestListItemRequestersVisibilityAndBatching(t *testing.T) {
	store := newFakeStore()
	base := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
	store.requests["r1"] = &Request{
		ID: "r1", MediaType: MediaTypeMovie, TMDBID: 300,
		Status: StatusCompleted, Outcome: OutcomeActive,
		RequestedByUserID: 1, RequestedByProfileID: "p-alice", CreatedAt: base,
	}
	store.follows = map[string]Follower{
		followKey(MediaTypeMovie, 300, 1, "p-alice-kid", "r1"): {UserID: 1, ProfileID: "p-alice-kid"},
		followKey(MediaTypeMovie, 300, 2, "p-bob", "r1"):       {UserID: 2, ProfileID: "p-bob"},
		followKey(MediaTypeMovie, 300, 3, "p-deleted", "r1"):   {UserID: 3, ProfileID: "p-deleted"},
	}
	store.followFor = map[string]string{
		followKey(MediaTypeMovie, 300, 1, "p-alice-kid", "r1"): "r1",
		followKey(MediaTypeMovie, 300, 2, "p-bob", "r1"):       "r1",
		followKey(MediaTypeMovie, 300, 3, "p-deleted", "r1"):   "r1",
	}
	store.followCreatedAt = map[string]time.Time{
		followKey(MediaTypeMovie, 300, 1, "p-alice-kid", "r1"): base.Add(time.Minute),
		followKey(MediaTypeMovie, 300, 2, "p-bob", "r1"):       base.Add(2 * time.Minute),
		followKey(MediaTypeMovie, 300, 3, "p-deleted", "r1"):   base.Add(3 * time.Minute),
	}

	stores := &requesterFakeStores{
		profiles: map[int][]userstore.Profile{
			1: {
				{ID: "p-alice", Name: "Alice", Avatar: "preset:avatar-1"},
				{ID: "p-alice-kid", Name: "Alice Kid", Avatar: "preset:avatar-2"},
			},
			2: {
				{ID: "p-bob", Name: "Bob", Avatar: "upload:avatars/2/p-bob/original"},
			},
			3: {}, // deleted profile
		},
	}
	svc := NewService(store, nil, nil)
	svc.SetProfileStores(stores)
	item := ItemIdentity{MediaType: MediaTypeMovie, TMDBIDs: []int{300}}

	// Requests disabled -> empty even for admin.
	store.settings.RequestsEnabled = false
	store.settings.ShowRequesters = true
	if got, err := svc.ListItemRequesters(t.Context(), Viewer{UserID: 1, ProfileID: "p-alice", IsAdmin: true}, item); err != nil || len(got) != 0 {
		t.Fatalf("requests disabled = %+v, err = %v; want empty", got, err)
	}

	// Requests enabled, show_requesters=false -> viewer sees only self; acting admin sees all existing profiles.
	store.settings.RequestsEnabled = true
	store.settings.ShowRequesters = false
	gotViewer, err := svc.ListItemRequesters(t.Context(), Viewer{UserID: 2, ProfileID: "p-bob"}, item)
	if err != nil {
		t.Fatalf("viewer ListItemRequesters: %v", err)
	}
	if len(gotViewer) != 1 || gotViewer[0].Name != "Bob" || !gotViewer[0].IsViewer {
		t.Fatalf("show_requesters=false viewer got %+v, want only Bob (is_viewer=true)", gotViewer)
	}

	// Reset call counter and verify acting admin loads each distinct account once and skips deleted profiles.
	stores.forUserCall = map[int]int{}
	gotAdmin, err := svc.ListItemRequesters(t.Context(), Viewer{UserID: 99, ProfileID: "p-admin", IsAdmin: true}, item)
	if err != nil {
		t.Fatalf("admin ListItemRequesters: %v", err)
	}
	if len(gotAdmin) != 3 {
		t.Fatalf("admin got %d entries %+v, want 3 (deleted skipped)", len(gotAdmin), gotAdmin)
	}
	if stores.forUserCall[1] != 1 || stores.forUserCall[2] != 1 || stores.forUserCall[3] != 1 {
		t.Fatalf("ForUser calls = %+v, want 1 per distinct user_id", stores.forUserCall)
	}

	// show_requesters=true -> non-admin sees all existing profiles.
	store.settings.ShowRequesters = true
	gotOther, err := svc.ListItemRequesters(t.Context(), Viewer{UserID: 2, ProfileID: "p-bob"}, item)
	if err != nil {
		t.Fatalf("show_requesters=true viewer: %v", err)
	}
	if len(gotOther) != 3 {
		t.Fatalf("show_requesters=true got %d entries %+v, want 3", len(gotOther), gotOther)
	}
	if gotOther[0].IsViewer || gotOther[1].IsViewer || !gotOther[2].IsViewer {
		t.Fatalf("unexpected IsViewer flags: %+v", gotOther)
	}
}
