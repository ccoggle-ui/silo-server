package apiv2

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/Silo-Server/silo-server/internal/api/handlers"
	catalogpkg "github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/profileavatar"
	mediarequests "github.com/Silo-Server/silo-server/internal/requests"
)

type requesterProfiles struct{ ProfileService }

func (requesterProfiles) ResolveAvatar(ctx context.Context, raw string) (string, string) {
	if strings.HasPrefix(raw, "upload:") {
		return "upload", "https://s3.example.test/" + strings.TrimPrefix(raw, "upload:") + "/256.jpg"
	}
	var none *profileavatar.Avatars
	return none.URL(ctx, raw)
}

func TestCatalogItemRequestersProjectionPrivacyAndCapabilities(t *testing.T) {
	deps, _ := catalogDeps(t)
	reqFake := &fakeRequests{
		itemRequesters: []mediarequests.ItemRequester{
			{
				UserID:    1,
				ProfileID: "p-owner",
				Name:      "Laura",
				Avatar:    "upload:avatars/1/p-owner/original",
				IsViewer:  true,
				Role:      mediarequests.RequesterRoleRequester,
				At:        fixedTime(),
			},
			{
				UserID:    2,
				ProfileID: "p-primary",
				Name:      "Sam",
				Avatar:    "upload:avatars/2/p-primary/original",
				IsViewer:  false,
				Role:      mediarequests.RequesterRoleFollower,
				At:        fixedTime().Add(time.Hour),
			},
			{
				UserID:    3,
				ProfileID: "p-preset",
				Name:      "Kai",
				Avatar:    "preset:avatar-3",
				IsViewer:  false,
				Role:      mediarequests.RequesterRoleFollower,
				At:        fixedTime().Add(2 * time.Hour),
			},
		},
	}
	deps.Profiles = requesterProfiles{ProfileService: deps.Profiles}
	deps.Requests = reqFake
	deps.RequestLifecycle = &fakeLifecycle{}
	deps.AdminRequests = fixtureAdminRequests()
	h := newTestHandler(t, deps)

	// Viewer sees own avatar_url (without upload: string in avatar), preset avatar
	// for Kai without avatar_url, and neither avatar nor avatar_url for Sam's
	// uploaded avatar. No user_id/profile_id is ever serialized.
	rec := do(t, h, http.MethodGet, Prefix+"/catalog/items/movie:heat-1995/requesters", "", with(bearer(memberToken), "X-Profile-Id", "p-owner"))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	raw := rec.Body.String()
	if strings.Contains(raw, "user_id") || strings.Contains(raw, "profile_id") || strings.Contains(raw, "p-primary") || strings.Contains(raw, "upload:") {
		t.Fatalf("leaked private identifier in body: %s", raw)
	}
	var body CatalogItemRequesterCollection
	decodeBody(t, rec.Body, &body)
	if len(body.Items) != 3 {
		t.Fatalf("items = %+v, want 3", body.Items)
	}
	if body.Items[0].ProfileName != "Laura" || body.Items[0].Avatar != "" || body.Items[0].AvatarURL == "" || !body.Items[0].IsViewer || body.Items[0].Role != "requester" {
		t.Fatalf("viewer entry = %+v", body.Items[0])
	}
	if body.Items[1].ProfileName != "Sam" || body.Items[1].Avatar != "" || body.Items[1].AvatarURL != "" || body.Items[1].IsViewer || body.Items[1].Role != "follower" {
		t.Fatalf("other upload entry = %+v", body.Items[1])
	}
	if body.Items[2].ProfileName != "Kai" || body.Items[2].Avatar != "preset:avatar-3" || body.Items[2].AvatarURL != "" {
		t.Fatalf("other preset entry = %+v", body.Items[2])
	}

	// Non-primary profile on admin account must NOT be marked acting admin.
	nonPrimaryAdmin := do(t, h, http.MethodGet, Prefix+"/catalog/items/movie:heat-1995/requesters", "", with(bearer(adminToken), "X-Profile-Id", "p-owner"))
	if nonPrimaryAdmin.Code != http.StatusOK {
		t.Fatalf("non-primary admin status = %d, body = %s", nonPrimaryAdmin.Code, nonPrimaryAdmin.Body.String())
	}
	if reqFake.lastViewer.IsAdmin {
		t.Fatalf("expected IsAdmin=false for non-primary profile on admin account")
	}

	// Primary profile on admin account IS acting admin.
	actingAdminRec := do(t, h, http.MethodGet, Prefix+"/catalog/items/movie:heat-1995/requesters", "", actingRequestAdmin)
	if actingAdminRec.Code != http.StatusOK {
		t.Fatalf("acting admin status = %d, body = %s", actingAdminRec.Code, actingAdminRec.Body.String())
	}
	if !reqFake.lastViewer.IsAdmin {
		t.Fatalf("expected IsAdmin=true for acting admin")
	}

	// Hidden/missing item returns 404.
	missing := do(t, h, http.MethodGet, Prefix+"/catalog/items/movie:missing/requesters", "", with(bearer(memberToken), "X-Profile-Id", "p-owner"))
	requireProblem(t, missing, TypeNotFound)

	// getRequestStatus advertises requesters_supported: true.
	statusRec := do(t, h, http.MethodGet, Prefix+"/requests/status", "", with(bearer(memberToken), "X-Profile-Id", "p-owner"))
	if statusRec.Code != http.StatusOK {
		t.Fatalf("status endpoint = %d, body = %s", statusRec.Code, statusRec.Body.String())
	}
	var statusBody FeatureStatus
	decodeBody(t, statusRec.Body, &statusBody)
	if !statusBody.RequestersSupported {
		t.Fatalf("expected requesters_supported=true, got %s", statusRec.Body.String())
	}

	// Admin capabilities advertise show_requesters_supported: true, and PUT
	// omitting show_requesters keeps the stored value.
	capRec := do(t, h, http.MethodGet, Prefix+"/admin/requests/capabilities", "", actingRequestAdmin)
	if capRec.Code != http.StatusOK {
		t.Fatalf("admin capabilities = %d, body = %s", capRec.Code, capRec.Body.String())
	}
	var capBody AdminRequestCapabilitiesOutputBody
	decodeBody(t, capRec.Body, &capBody)
	if !capBody.ShowRequestersSupported {
		t.Fatalf("expected show_requesters_supported=true, got %s", capRec.Body.String())
	}

	settingsRec := do(t, h, http.MethodGet, Prefix+"/admin/request-settings", "", actingRequestAdmin)
	if settingsRec.Code != http.StatusOK {
		t.Fatalf("get settings = %d, body = %s", settingsRec.Code, settingsRec.Body.String())
	}
	etag := settingsRec.Header().Get("ETag")
	putOn := do(t, h, http.MethodPut, Prefix+"/admin/request-settings", `{"requests_enabled":true,"global_max_requests":5,"global_window_days":7,"global_auto_approval_enabled":false,"force_dual_quality":false,"show_requesters":true}`, with(actingRequestAdmin, "If-Match", etag))
	if putOn.Code != http.StatusOK {
		t.Fatalf("put show_requesters=true = %d, body = %s", putOn.Code, putOn.Body.String())
	}
	var sOn AdminRequestSettings
	decodeBody(t, putOn.Body, &sOn)
	if sOn.ShowRequesters == nil || !*sOn.ShowRequesters {
		t.Fatalf("expected show_requesters=true after PUT, got %s", putOn.Body.String())
	}
	putOmit := do(t, h, http.MethodPut, Prefix+"/admin/request-settings", `{"requests_enabled":true,"global_max_requests":5,"global_window_days":7,"global_auto_approval_enabled":false,"force_dual_quality":false}`, with(actingRequestAdmin, "If-Match", putOn.Header().Get("ETag")))
	if putOmit.Code != http.StatusOK {
		t.Fatalf("put omitting show_requesters = %d, body = %s", putOmit.Code, putOmit.Body.String())
	}
	var sKeep AdminRequestSettings
	decodeBody(t, putOmit.Body, &sKeep)
	if sKeep.ShowRequesters == nil || !*sKeep.ShowRequesters {
		t.Fatalf("omitting show_requesters clobbered stored value: %s", putOmit.Body.String())
	}
}

func TestCatalogItemRequestersNonTitleItemReturnsEmpty(t *testing.T) {
	deps, _ := catalogDeps(t)
	deps.CatalogItems = &nonMovieCatalogItemService{fakeCatalog: &fakeCatalog{}}
	deps.Requests = &fakeRequests{
		itemRequesters: []mediarequests.ItemRequester{{UserID: 1, ProfileID: "p-owner", Name: "Laura", Role: mediarequests.RequesterRoleRequester, At: fixedTime()}},
	}
	h := newTestHandler(t, deps)
	rec := do(t, h, http.MethodGet, Prefix+"/catalog/items/audiobook:dune/requesters", "", with(bearer(memberToken), "X-Profile-Id", "p-owner"))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var parsed map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &parsed); err != nil {
		t.Fatal(err)
	}
	if items, ok := parsed["items"].([]any); !ok || len(items) != 0 {
		t.Fatalf("expected empty non-null items array, got %s", rec.Body.String())
	}
}

type nonMovieCatalogItemService struct{ *fakeCatalog }

func (nonMovieCatalogItemService) ItemDetail(_ context.Context, _ handlers.ItemViewer, id string) (*catalogpkg.ItemDetail, error) {
	return &catalogpkg.ItemDetail{ContentID: id, Type: "audiobook", Title: "Dune"}, nil
}

func catalogItemRequestersFixtureCases() []fixtureCase {
	viewer := with(bearer(memberToken), "X-Profile-Id", "p-owner")
	return []fixtureCase{
		{
			name:          "list_catalog_item_requesters_ok",
			operationID:   opListItemRequesters,
			scenario:      "Requesters and followers of a library movie: viewer sees own avatar_url and other accounts only show display name and preset avatar.",
			method:        http.MethodGet,
			path:          Prefix + "/catalog/items/movie:heat-1995/requesters",
			headers:       viewer,
			status:        http.StatusOK,
			assertHeaders: []string{"Content-Type", "Cache-Control"},
			schema:        "#/components/schemas/CatalogItemRequesterCollection",
		},
	}
}
