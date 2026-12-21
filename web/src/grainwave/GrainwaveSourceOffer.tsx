/* eslint-disable formatjs/no-literal-string-in-jsx -- AGPL §13 fork attribution kept outside upstream locale catalogs */
import { SettingsGroup } from "@/components/settings/SettingsGroup";

const GRAINWAVE_WEB_SOURCE_URL = "https://github.com/ccoggle-ui/silo-server/tree/grainwave/main";
const UPSTREAM_SILO_SOURCE_URL = "https://github.com/Silo-Server/silo-server";

interface GrainwaveSourceOfferProps {
  variant: "footer" | "settings";
}

/**
 * Visible AGPL-3.0 §13 Corresponding Source offer shown on the sign-in page
 * and in user Account Settings (not only admin pages).
 */
export function GrainwaveSourceOffer({ variant }: GrainwaveSourceOfferProps) {
  if (variant === "footer") {
    return (
      <footer className="text-muted-foreground relative z-1 max-w-md text-center text-xs leading-5">
        <span>Grainwave — based on Silo (AGPL-3.0). </span>
        <a
          href={GRAINWAVE_WEB_SOURCE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-foreground/80 hover:text-foreground underline underline-offset-4"
        >
          Source code
        </a>
        <span className="whitespace-nowrap">
          <span> · </span>
          <a
            href={UPSTREAM_SILO_SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground/80 hover:text-foreground underline underline-offset-4"
          >
            Upstream Silo
          </a>
        </span>
      </footer>
    );
  }

  return (
    <SettingsGroup
      title="About Grainwave"
      description="Grainwave is a fork of Silo licensed under AGPL-3.0-or-later and is not affiliated with Silo Media L.L.C."
    >
      <div className="space-y-2 text-sm">
        <p className="text-muted-foreground">
          Complete corresponding source code for this web interface is available publicly under the
          GNU Affero General Public License v3.0 or later.
        </p>
        <div className="flex flex-wrap gap-x-5 gap-y-1.5 pt-1">
          <a
            href={GRAINWAVE_WEB_SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary font-medium underline underline-offset-4"
          >
            Grainwave web source (grainwave/main)
          </a>
          <a
            href={UPSTREAM_SILO_SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground hover:text-foreground underline underline-offset-4"
          >
            Upstream Silo project
          </a>
        </div>
      </div>
    </SettingsGroup>
  );
}
