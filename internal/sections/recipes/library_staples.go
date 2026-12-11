package recipes

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/Silo-Server/silo-server/internal/catalog"
)

// libStapleParams is the (empty) param shape for parameter-free library staples.
type libStapleParams struct{}

// libStaple wraps a delegated resolver func with Recipe metadata.
type libStaple struct {
	typ         string
	displayName string
	icon        string
	descShort   string
	cacheTTL    time.Duration
	presets     []GalleryPreset
	hidden      bool
}

func (l *libStaple) Type() string   { return l.typ }
func (l *libStaple) NewParams() any { return &libStapleParams{} }
func (l *libStaple) Validate(raw json.RawMessage) error {
	if l.typ == "requested_by_you" || l.typ == "recently_requested" {
		// The request rows honor an optional media_scope: "movie" or
		// "series" only. Validate the scope the fetcher applies, read with
		// the same parser it uses, so a legacy filter_type that overrides
		// media_scope is judged by the scope that will actually run, and a
		// flat library filter still keeps media_scope in that reading.
		var params struct {
			MediaScope string `json:"media_scope"`
			FilterType string `json:"filter_type"`
		}
		if len(raw) > 0 {
			if err := decodeParams(l.typ, raw, &params); err != nil {
				return err
			}
		}
		switch catalog.ParseRequestedSectionScope(raw) {
		case "", "movie", "series":
			return nil
		default:
			return fmt.Errorf("media_scope must be 'movie' or 'series'")
		}
	}
	if l.typ != "continue_watching" {
		return nil // any JSON is acceptable; missing fields ignored
	}
	var params struct {
		ContinueType string `json:"continue_type"`
	}
	if len(raw) > 0 {
		if err := decodeParams(l.typ, raw, &params); err != nil {
			return err
		}
	}
	switch strings.ToLower(strings.TrimSpace(params.ContinueType)) {
	case "", "watching", "listening", "reading":
		return nil
	default:
		return fmt.Errorf("continue_type must be 'watching', 'listening', or 'reading'")
	}
}
func (l *libStaple) DefaultCacheTTL() time.Duration { return l.cacheTTL }

func (l *libStaple) Definition() RecipeDefinition {
	presets := l.presets
	if presets == nil {
		presets = []GalleryPreset{
			{
				Key:              l.typ + "_default",
				DisplayName:      l.displayName,
				Icon:             l.icon,
				DescriptionShort: l.descShort,
				DefaultParams:    json.RawMessage(`{}`),
			},
		}
	}
	return RecipeDefinition{
		Type:     l.typ,
		Category: CategoryLibraryStaples,
		Presets:  presets,
		Hidden:   l.hidden,
	}
}

// Resolve delegates to the bridge installed by package sections (see Task 1.8).
func (l *libStaple) Resolve(rc ResolverContext) (ResolvedItems, error) {
	return delegateResolve(l.typ, rc)
}

func init() {
	Register(&libStaple{typ: "recently_added", displayName: "Recently Added", icon: "🆕", descShort: "Latest additions to your library.", cacheTTL: 5 * time.Minute})
	Register(&libStaple{typ: "recently_released", displayName: "New Releases", icon: "🎬", descShort: "Recently released titles.", cacheTTL: 30 * time.Minute})
	Register(&libStaple{
		typ:         "continue_watching",
		displayName: "Continue Watching",
		icon:        "▶️",
		descShort:   "Pick up where you left off.",
		cacheTTL:    time.Minute,
		presets: []GalleryPreset{
			{
				Key:              "continue_watching_default",
				DisplayName:      "Continue Watching",
				Icon:             "▶️",
				DescriptionShort: "Pick up movies and episodes where you left off.",
				DefaultParams:    json.RawMessage(`{"continue_type":"watching"}`),
			},
			{
				Key:              "continue_listening_default",
				DisplayName:      "Continue Listening",
				Icon:             "🎧",
				DescriptionShort: "Pick up audiobooks where you left off.",
				DefaultParams:    json.RawMessage(`{"continue_type":"listening"}`),
			},
		},
	})
	// next_up stays registered for the Next Up row the server inserts when a
	// profile's ui.next_up_mode is separate. No surface may add one (see
	// refusesNewRow in package handlers), so the gallery leaves it out.
	Register(&libStaple{typ: "next_up", displayName: "Next Up", icon: "📺", descShort: "Next episodes ready to watch.", cacheTTL: time.Minute, hidden: true})
	Register(&libStaple{typ: "next_in_series", displayName: "Next in Series", icon: "📚", descShort: "The next audiobook in series you've finished.", cacheTTL: time.Minute})
	Register(&libStaple{typ: "watchlist", displayName: "Watchlist", icon: "🔖", descShort: "Items you've saved to watch.", cacheTTL: time.Minute})
	Register(&libStaple{typ: "favorites", displayName: "Favorites", icon: "⭐", descShort: "Your favorites.", cacheTTL: time.Minute})
	Register(&libStaple{typ: "random", displayName: "Surprise Me", icon: "🎲", descShort: "A random selection from your library.", cacheTTL: 5 * time.Minute})
	Register(&libStaple{
		typ:         "requested_by_you",
		displayName: "Your Requests",
		icon:        "📬",
		descShort:   "Titles you requested that are now in the library.",
		cacheTTL:    time.Minute,
		presets: []GalleryPreset{
			{
				Key:              "requested_by_you_default",
				DisplayName:      "Your Requests",
				Icon:             "📬",
				DescriptionShort: "Titles you requested that are now in the library.",
				DefaultParams:    json.RawMessage(`{}`),
			},
			{
				Key:              "requested_by_you_movies",
				DisplayName:      "Movies You Requested",
				Icon:             "📬",
				DescriptionShort: "Movies you requested that are now in the library.",
				DefaultParams:    json.RawMessage(`{"media_scope":"movie"}`),
			},
			{
				Key:              "requested_by_you_series",
				DisplayName:      "Shows You Requested",
				Icon:             "📬",
				DescriptionShort: "TV shows you requested that are now in the library.",
				DefaultParams:    json.RawMessage(`{"media_scope":"series"}`),
			},
		},
	})
	Register(&libStaple{
		typ:         "recently_requested",
		displayName: "Recently Requested",
		icon:        "📥",
		descShort:   "Titles anyone requested that are now in the library.",
		cacheTTL:    time.Minute,
		presets: []GalleryPreset{
			{
				Key:              "recently_requested_default",
				DisplayName:      "Recently Requested",
				Icon:             "📥",
				DescriptionShort: "Titles anyone requested that are now in the library.",
				DefaultParams:    json.RawMessage(`{}`),
			},
			{
				Key:              "recently_requested_movies",
				DisplayName:      "Recently Requested Movies",
				Icon:             "📥",
				DescriptionShort: "Movies anyone requested that are now in the library.",
				DefaultParams:    json.RawMessage(`{"media_scope":"movie"}`),
			},
			{
				Key:              "recently_requested_series",
				DisplayName:      "Recently Requested Shows",
				Icon:             "📥",
				DescriptionShort: "TV shows anyone requested that are now in the library.",
				DefaultParams:    json.RawMessage(`{"media_scope":"series"}`),
			},
		},
	})
}
