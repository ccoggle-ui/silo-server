package apiv2

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/Silo-Server/silo-server/internal/access"
	"github.com/Silo-Server/silo-server/internal/api/handlers"
	apimw "github.com/Silo-Server/silo-server/internal/api/middleware"
	"github.com/Silo-Server/silo-server/internal/auth"
	catalogpkg "github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/models"
	mediarequests "github.com/Silo-Server/silo-server/internal/requests"
	"github.com/Silo-Server/silo-server/internal/scanner"
	"github.com/Silo-Server/silo-server/internal/userstore"
	"github.com/Silo-Server/silo-server/internal/userstore/pgstore"
)

// TestCatalogItemRequestersVisibilityDB exercises listCatalogItemRequesters
// end to end against Postgres:
//   - show_requesters=false: viewer sees only self; acting admin sees all;
//     non-primary profile on admin account sees only self
//   - show_requesters=true: other account sees requester and follower names, no IDs
//   - profile lacking library access gets 404
//   - requests_enabled=false: everyone gets empty list
func TestCatalogItemRequestersVisibilityDB(t *testing.T) {
	pool := viewerAccessTestPool(t)
	ctx := t.Context()
	sfx := strconv.FormatInt(time.Now().UnixNano(), 10)

	var prevSettings mediarequests.Settings
	hadSettings := false
	if s, err := mediarequests.NewRepository(pool, nil).GetSettings(ctx); err == nil {
		prevSettings = s
		hadSettings = s.Revision > 0
	}
	t.Cleanup(func() {
		cleanCtx := context.WithoutCancel(context.Background())
		if hadSettings {
			_, _ = pool.Exec(cleanCtx, `
				UPDATE request_settings
				SET requests_enabled = $1, global_max_requests = $2, global_window_days = $3,
				    global_auto_approval_enabled = $4, force_dual_quality = $5,
				    watchlist_requests = $6, show_requesters = $7
				WHERE id = true`,
				prevSettings.RequestsEnabled, prevSettings.GlobalMaxRequests, prevSettings.GlobalWindowDays,
				prevSettings.GlobalAutoApprovalEnabled, prevSettings.ForceDualQuality,
				prevSettings.WatchlistRequests, prevSettings.ShowRequesters)
		} else {
			_, _ = pool.Exec(cleanCtx, `DELETE FROM request_settings WHERE id = true`)
		}
	})

	allowedLib := seedLibrary(t, pool, "req-vis-allowed-"+sfx)
	otherLib := seedLibrary(t, pool, "req-vis-other-"+sfx)
	movieID := "req-vis-movie-" + sfx
	t.Cleanup(func() {
		cleanCtx := context.WithoutCancel(context.Background())
		mustExec(t, pool, `DELETE FROM media_requests WHERE id LIKE $1`, "req-vis-"+sfx+"%")
		mustExec(t, pool, `DELETE FROM media_files WHERE content_id = $1`, movieID)
		mustExec(t, pool, `DELETE FROM media_items WHERE content_id = $1`, movieID)
		_, _ = pool.Exec(cleanCtx, `DELETE FROM users WHERE username LIKE $1`, "req-vis-"+sfx+"%")
	})

	tmdbNum := int(time.Now().UnixNano()%900000) + 100000
	mustExec(t, pool, `INSERT INTO media_items (content_id, type, title, status, tmdb_id) VALUES ($1, 'movie', 'Visibility Film', 'matched', $2)`, movieID, strconv.Itoa(tmdbNum))
	mustExec(t, pool, `INSERT INTO media_item_libraries (content_id, media_folder_id) VALUES ($1, $2)`, movieID, allowedLib)
	mustExec(t, pool, `INSERT INTO media_files (media_folder_id, file_path, content_id, container, resolution, duration, file_size) VALUES ($1, $2, $3, 'mkv', '1080p', 600, 1024)`, allowedLib, "/media/reqvis/"+movieID+".mkv", movieID)

	var adminID, requesterID, followerID int
	for _, acc := range []struct {
		target *int
		name   string
		role   string
	}{
		{&adminID, "admin", models.RoleAdmin},
		{&requesterID, "requester", models.RoleUser},
		{&followerID, "follower", models.RoleUser},
	} {
		uname := fmt.Sprintf("req-vis-%s-%s", sfx, acc.name)
		if err := pool.QueryRow(ctx, `INSERT INTO users (username, email, password_hash, role, enabled) VALUES ($1, $2, 'hash', $3, true) RETURNING id`, uname, uname+"@example.test", acc.role).Scan(acc.target); err != nil {
			t.Fatalf("seed user %s: %v", acc.name, err)
		}
	}

	stores := pgstore.NewPostgresProvider(pool)
	seedProfile := func(userID int, p userstore.Profile) {
		t.Helper()
		s, err := stores.ForUser(ctx, userID)
		if err != nil {
			t.Fatalf("ForUser %d: %v", userID, err)
		}
		if err := s.CreateProfile(ctx, p); err != nil {
			t.Fatalf("CreateProfile %s: %v", p.ID, err)
		}
	}
	seedProfile(adminID, userstore.Profile{ID: "admin-primary", Name: "Admin Parent", Avatar: "preset:avatar-1", IsPrimary: true})
	seedProfile(adminID, userstore.Profile{ID: "admin-other", Name: "Admin Child", Avatar: "preset:avatar-2"})
	seedProfile(requesterID, userstore.Profile{ID: "req-prof", Name: "Requester Alice", Avatar: fmt.Sprintf("upload:avatars/%d/req-prof/original", requesterID), IsPrimary: true})
	seedProfile(followerID, userstore.Profile{ID: "fol-prof", Name: "Follower Bob", Avatar: "preset:avatar-3", IsPrimary: true})
	seedProfile(followerID, userstore.Profile{ID: "fol-nolib", Name: "Restricted Bob", LibraryRestrictionsEnabled: true, AllowedLibraryIDs: []int{otherLib}})

	reqRepo := mediarequests.NewRepository(pool, nil)
	reqID := "req-vis-" + sfx + "-1"
	if _, err := reqRepo.CreateRequest(ctx, mediarequests.CreateRequestRecord{
		ID:        reqID,
		Input:     mediarequests.CreateRequestInput{MediaType: mediarequests.MediaTypeMovie, TMDBID: tmdbNum, Title: "Visibility Film"},
		Status:    mediarequests.StatusCompleted,
		Outcome:   mediarequests.OutcomeActive,
		Requester: mediarequests.Viewer{UserID: requesterID, ProfileID: "req-prof"},
		Now:       fixedTime(),
	}); err != nil {
		t.Fatalf("CreateRequest: %v", err)
	}
	mustExec(t, pool, `INSERT INTO media_request_follows (media_type, tmdb_id, user_id, profile_id, request_id, created_at, notified_at) VALUES ('movie', $1, $2, 'fol-prof', $3, $4, $4)`,
		tmdbNum, followerID, reqID, fixedTime().Add(time.Hour))

	providerIDRepo := catalogpkg.NewProviderIDRepository(pool)
	browseRepo, itemRepo := catalogpkg.NewBrowseRepository(pool), catalogpkg.NewItemRepository(pool)
	episodeRepo, seasonRepo := catalogpkg.NewEpisodeRepository(pool), catalogpkg.NewSeasonRepository(pool)
	detailSvc := catalogpkg.NewDetailService(itemRepo, episodeRepo, seasonRepo, catalogpkg.NewPersonRepository(pool), scanner.NewFileRepository(pool))
	itemsH := handlers.NewItemsHandler(browseRepo, itemRepo, episodeRepo, seasonRepo, nil, nil, stores, detailSvc, providerIDRepo)

	reqSvc := mediarequests.NewService(reqRepo, nil, mediarequests.NewCatalogPresence(itemRepo, providerIDRepo))
	reqSvc.SetProfileStores(stores)

	usersMap := map[int]*models.User{
		adminID:     {ID: adminID, Role: models.RoleAdmin, Enabled: true},
		requesterID: {ID: requesterID, Role: models.RoleUser, Enabled: true},
		followerID:  {ID: followerID, Role: models.RoleUser, Enabled: true},
	}
	claims := map[string]*auth.Claims{
		"tok-admin":     {UserID: adminID, Role: models.RoleAdmin, SessionID: "sa", TokenType: auth.TokenTypeAccess},
		"tok-requester": {UserID: requesterID, Role: models.RoleUser, SessionID: "sr", TokenType: auth.TokenTypeAccess},
		"tok-follower":  {UserID: followerID, Role: models.RoleUser, SessionID: "sf", TokenType: auth.TokenTypeAccess},
	}
	sessions := fakeSessions{roles: map[string]string{"sa": models.RoleAdmin, "sr": models.RoleUser, "sf": models.RoleUser}}
	primaryCheck := func(ctx context.Context, userID int, profileID string) (bool, bool, error) {
		s, err := stores.ForUser(ctx, userID)
		if err != nil {
			return false, false, err
		}
		p, err := s.GetProfile(ctx, profileID)
		if err != nil || p == nil {
			return false, false, err
		}
		return p.IsPrimary, usersMap[userID].Role == models.RoleAdmin, nil
	}

	deps := Dependencies{
		CursorSecret:     []byte("synthetic-requesters-db-test-key"),
		Auth:             apimw.NewAuthMiddleware(fakeTokens{claims}, sessions, fakeAPIKeys{}, fakeUsers{usersMap}),
		ViewerAccess:     apimw.NewViewerAccessMiddleware(access.NewResolver(auth.NewUserRepository(pool), stores, nil)),
		HouseholdProfile: apimw.NewHouseholdProfileGate(stores).Require,
		ActingAdmin:      apimw.NewActingAdminDecider(primaryCheck, nil),
		CatalogAccess:    itemsH,
		CatalogItems:     handlers.NewCatalogResourceHandler(itemsH),
		Requests:         reqSvc,
		AdminRequests:    reqSvc,
	}
	h := newTestHandler(t, deps)

	setSettings := func(enabled, show bool) {
		t.Helper()
		_, err := reqRepo.UpdateSettingsConditional(ctx, mediarequests.Settings{
			RequestsEnabled:   enabled,
			GlobalMaxRequests: 5,
			GlobalWindowDays:  7,
			WatchlistRequests: true,
			ShowRequesters:    show,
		}, -1)
		if err != nil {
			t.Fatalf("UpdateSettingsConditional: %v", err)
		}
	}

	path := Prefix + "/catalog/items/" + movieID + "/requesters"

	// 1. requests_enabled=true, show_requesters=false:
	//    - Follower sees only self (is_viewer=true).
	//    - Non-primary profile on admin account sees empty (not acting admin).
	//    - Acting admin sees both requester and follower, with no private IDs.
	setSettings(true, false)

	recFol := do(t, h, http.MethodGet, path, "", with(bearer("tok-follower"), "X-Profile-Id", "fol-prof"))
	if recFol.Code != http.StatusOK {
		t.Fatalf("follower off: %d %s", recFol.Code, recFol.Body.String())
	}
	var folBody CatalogItemRequesterCollection
	decodeBody(t, recFol.Body, &folBody)
	if len(folBody.Items) != 1 || folBody.Items[0].ProfileName != "Follower Bob" || !folBody.Items[0].IsViewer || folBody.Items[0].Role != "follower" {
		t.Fatalf("follower show_requesters=false got %+v", folBody.Items)
	}

	recAdminChild := do(t, h, http.MethodGet, path, "", with(bearer("tok-admin"), "X-Profile-Id", "admin-other"))
	if recAdminChild.Code != http.StatusOK {
		t.Fatalf("admin child off: %d %s", recAdminChild.Code, recAdminChild.Body.String())
	}
	var childBody CatalogItemRequesterCollection
	decodeBody(t, recAdminChild.Body, &childBody)
	if len(childBody.Items) != 0 {
		t.Fatalf("non-primary admin profile saw %+v, want empty", childBody.Items)
	}

	recAdmin := do(t, h, http.MethodGet, path, "", with(bearer("tok-admin"), "X-Profile-Id", "admin-primary"))
	if recAdmin.Code != http.StatusOK {
		t.Fatalf("acting admin off: %d %s", recAdmin.Code, recAdmin.Body.String())
	}
	var adminBody CatalogItemRequesterCollection
	decodeBody(t, recAdmin.Body, &adminBody)
	if len(adminBody.Items) != 2 {
		t.Fatalf("acting admin got %+v, want 2", adminBody.Items)
	}
	if strings.Contains(recAdmin.Body.String(), "req-prof") || strings.Contains(recAdmin.Body.String(), "fol-prof") || strings.Contains(recAdmin.Body.String(), "user_id") {
		t.Fatalf("acting admin response leaked IDs: %s", recAdmin.Body.String())
	}

	// 2. show_requesters=true: follower sees requester + follower names, no IDs or uploaded avatar URLs.
	setSettings(true, true)
	recFolOn := do(t, h, http.MethodGet, path, "", with(bearer("tok-follower"), "X-Profile-Id", "fol-prof"))
	if recFolOn.Code != http.StatusOK {
		t.Fatalf("follower on: %d %s", recFolOn.Code, recFolOn.Body.String())
	}
	rawOn := recFolOn.Body.String()
	if strings.Contains(rawOn, "req-prof") || strings.Contains(rawOn, "fol-prof") || strings.Contains(rawOn, "user_id") || strings.Contains(rawOn, "upload:") {
		t.Fatalf("show_requesters=true leaked private data: %s", rawOn)
	}
	var folOnBody CatalogItemRequesterCollection
	decodeBody(t, recFolOn.Body, &folOnBody)
	if len(folOnBody.Items) != 2 ||
		folOnBody.Items[0].ProfileName != "Requester Alice" || folOnBody.Items[0].Role != "requester" || folOnBody.Items[0].IsViewer || folOnBody.Items[0].Avatar != "" || folOnBody.Items[0].AvatarURL != "" ||
		folOnBody.Items[1].ProfileName != "Follower Bob" || folOnBody.Items[1].Role != "follower" || !folOnBody.Items[1].IsViewer || folOnBody.Items[1].Avatar != "preset:avatar-3" {
		t.Fatalf("show_requesters=true items = %+v", folOnBody.Items)
	}

	// 3. Profile lacking access to the item's library gets 404.
	recDenied := do(t, h, http.MethodGet, path, "", with(bearer("tok-follower"), "X-Profile-Id", "fol-nolib"))
	requireProblem(t, recDenied, TypeNotFound)

	// 4. requests_enabled=false -> empty list for everyone (acting admin included).
	setSettings(false, true)
	recDisabled := do(t, h, http.MethodGet, path, "", with(bearer("tok-admin"), "X-Profile-Id", "admin-primary"))
	if recDisabled.Code != http.StatusOK {
		t.Fatalf("requests disabled: %d %s", recDisabled.Code, recDisabled.Body.String())
	}
	var disabledBody CatalogItemRequesterCollection
	decodeBody(t, recDisabled.Body, &disabledBody)
	if len(disabledBody.Items) != 0 {
		t.Fatalf("requests_enabled=false got %+v, want empty", disabledBody.Items)
	}
}
