package apiv2

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"github.com/Silo-Server/silo-server/internal/api/handlers"
	apimw "github.com/Silo-Server/silo-server/internal/api/middleware"
	catalogpkg "github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/imagesize"
	"github.com/Silo-Server/silo-server/internal/profileavatar"
	mediarequests "github.com/Silo-Server/silo-server/internal/requests"
)

const opListItemRequesters = "listCatalogItemRequesters"

// CatalogItemRequestersService is the slice of *requests.Service used by
// listCatalogItemRequesters.
type CatalogItemRequestersService interface {
	ListItemRequesters(ctx context.Context, viewer mediarequests.Viewer, item mediarequests.ItemIdentity) ([]mediarequests.ItemRequester, error)
}

// CatalogItemRequestersInput names the library title whose requesters and
// followers are listed.
type CatalogItemRequestersInput struct {
	ID        string `path:"id" doc:"Content id of the movie or series" example:"movie:heat-1995"`
	LibraryID ID     `query:"library_id" doc:"The library the title is being viewed in, used for item visibility checks as on getCatalogItem" example:"1"`
}

// CatalogItemRequester is one profile that requested or followed a library
// title. Identifiers of other accounts are omitted.
type CatalogItemRequester struct {
	ProfileName string  `json:"profile_name" doc:"Display name of the requesting or following profile" example:"Alice"`
	Avatar      string  `json:"avatar" doc:"Built-in avatar identifier; empty when the profile has no avatar or uses an uploaded image" example:"preset:avatar-1"`
	AvatarURL   string  `json:"avatar_url,omitempty" format:"uri-reference" doc:"Avatar image URL for the viewer's own account when available; absent for other accounts and when none" example:"/profile-avatars/avatar-1.svg"`
	IsViewer    bool    `json:"is_viewer" doc:"Whether this entry belongs to the viewing profile"`
	Role        string  `json:"role" enum:"requester,follower" doc:"Whether the profile created the request or followed it" example:"requester"`
	At          Instant `json:"at" example:"2026-01-02T03:04:05.000Z"`
}

// CatalogItemRequesterCollection is the listCatalogItemRequesters response.
type CatalogItemRequesterCollection struct {
	Collection[CatalogItemRequester]
}

// CatalogItemRequesterCollectionOutput is the listCatalogItemRequesters response.
type CatalogItemRequesterCollectionOutput struct {
	Body CatalogItemRequesterCollection
}

func registerCatalogItemRequesters(reg *Registry) {
	Register(reg, viewerOperation(humaOp(http.MethodGet, Prefix+"/catalog/items/{id}/requesters", opListItemRequesters, "catalog",
		"The profiles that requested or followed a library movie or series. Returns an empty list when requests are disabled or the item is not a movie or series. When show_requesters is off, only the viewing profile's own entry is returned unless the caller is an acting administrator. 404 when the item is missing or hidden from the viewer.")), reg.listCatalogItemRequesters)
}

func (reg *Registry) listCatalogItemRequesters(ctx context.Context, in *CatalogItemRequestersInput) (*CatalogItemRequesterCollectionOutput, error) {
	catalogSvc, p := reg.catalogItems()
	if p != nil {
		return nil, p
	}
	reqSvc, ok := reg.deps.Requests.(CatalogItemRequestersService)
	if !ok {
		return nil, unavailable("requests")
	}
	isAdmin, err := apimw.ActingAdmin(ctx)
	if err != nil {
		return nil, serviceProblem(err)
	}
	viewer, p := reg.itemViewer(ctx, imagesize.Request{}, in.LibraryID, "")
	if p != nil {
		return nil, p
	}
	detail, err := readViewerWithLibraryFallback(viewer, func(v handlers.ItemViewer) (*catalogpkg.ItemDetail, error) {
		return catalogSvc.ItemDetail(ctx, v, in.ID)
	})
	if err != nil {
		return nil, serviceProblem(err)
	}
	if detail.Type != string(mediarequests.MediaTypeMovie) && detail.Type != string(mediarequests.MediaTypeSeries) {
		return &CatalogItemRequesterCollectionOutput{
			Body: CatalogItemRequesterCollection{Collection: NewCollection([]CatalogItemRequester{})},
		}, nil
	}

	identity := itemIdentityFromDetail(detail)
	reqViewer := mediarequests.Viewer{
		UserID:    claimsFrom(ctx).UserID,
		ProfileID: viewer.ProfileID,
		IsAdmin:   isAdmin,
	}
	entries, err := reqSvc.ListItemRequesters(ctx, reqViewer, identity)
	if err != nil {
		return nil, requestProblem(err)
	}
	items := make([]CatalogItemRequester, 0, len(entries))
	for _, entry := range entries {
		avatar, avatarURL := reg.resolveRequesterAvatar(ctx, entry.UserID == reqViewer.UserID, entry.Avatar)
		items = append(items, CatalogItemRequester{
			ProfileName: entry.Name,
			Avatar:      avatar,
			AvatarURL:   avatarURL,
			IsViewer:    entry.IsViewer,
			Role:        string(entry.Role),
			At:          NewInstant(entry.At),
		})
	}
	return &CatalogItemRequesterCollectionOutput{
		Body: CatalogItemRequesterCollection{Collection: NewCollection(items)},
	}, nil
}

func itemIdentityFromDetail(detail *catalogpkg.ItemDetail) mediarequests.ItemIdentity {
	id := mediarequests.ItemIdentity{
		ContentID: detail.ContentID,
		MediaType: mediarequests.MediaType(detail.Type),
	}
	if tmdbText := catalogpkg.NormalizeTMDBID(detail.TmdbID); tmdbText != "" {
		if n, err := strconv.Atoi(tmdbText); err == nil && n > 0 {
			id.TMDBIDs = []int{n}
		}
	}
	if tvdbText := strings.TrimSpace(detail.TvdbID); tvdbText != "" {
		if n, err := strconv.Atoi(tvdbText); err == nil && n > 0 {
			id.TVDBIDs = []int{n}
		}
	}
	if imdb := strings.ToLower(strings.TrimSpace(detail.ImdbID)); imdb != "" {
		id.IMDbIDs = []string{imdb}
	}
	return id
}

func (reg *Registry) resolveRequesterAvatar(ctx context.Context, sameAccount bool, raw string) (avatar, avatarURL string) {
	var source, url string
	if resolver, ok := reg.deps.Profiles.(interface {
		ResolveAvatar(context.Context, string) (string, string)
	}); ok {
		source, url = resolver.ResolveAvatar(ctx, raw)
	} else {
		var none *profileavatar.Avatars
		source, url = none.URL(ctx, raw)
	}
	if source == "preset" {
		avatar = strings.TrimSpace(raw)
	}
	if sameAccount {
		avatarURL = url
	}
	return avatar, avatarURL
}
