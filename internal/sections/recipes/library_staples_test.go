package recipes

import (
	"encoding/json"
	"testing"
)

// The request rows validate the scope the fetcher applies: the scope is read
// with the shared section-config parser, so a legacy filter_type overrides
// media_scope, and a flat library filter does not drop media_scope.
func TestRequestedRowValidateMediaScope(t *testing.T) {
	for _, recipe := range []string{"requested_by_you", "recently_requested"} {
		rec, ok := Get(recipe)
		if !ok {
			t.Fatalf("recipe %q is not registered", recipe)
		}
		for _, tc := range []struct {
			config string
			valid  bool
		}{
			{`{}`, true},
			{`{"media_scope":"movie"}`, true},
			{`{"media_scope":"series"}`, true},
			{`{"filter_type":"series"}`, true},
			{`{"media_scope":"movie","filter_library_id":3}`, true},
			{`{"media_scope":"series","filter_library_ids":[3]}`, true},
			{`{"media_scope":"movie","filter_type":"audiobook"}`, false},
			{`{"filter_type":"audiobook"}`, false},
			{`{"media_scope":"audiobook","filter_library_id":3}`, false},
		} {
			err := rec.Validate(json.RawMessage(tc.config))
			if tc.valid && err != nil {
				t.Errorf("%s Validate(%s) = %v, want accepted", recipe, tc.config, err)
			}
			if !tc.valid && err == nil {
				t.Errorf("%s Validate(%s) accepted, want rejected", recipe, tc.config)
			}
		}
	}
}
