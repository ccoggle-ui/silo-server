// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState } from "react";
import { GatewayProblemError } from "../api/gatewayClient";
import type { SaveChannelListInput } from "../api/queries";
import { normalizeChannelIds } from "./channelOrder";

/** A synced list as the gateway returns it. */
export interface ChannelList {
  etag: string;
  channelIds: string[];
}

export interface ChannelListConflict {
  /** The other device's list, or null while it could not be loaded. */
  latest: ChannelList | null;
}

interface ChannelListDraftOptions<E> {
  /** The list as last loaded; undefined until it has loaded. */
  current: ChannelList | undefined;
  /** Applies an edit to a saved list. Must also work on a newer list than the one edited. */
  apply: (savedIds: string[], edit: E) => string[];
  save: (input: SaveChannelListInput) => Promise<unknown>;
  reload: () => Promise<ChannelList>;
}

/**
 * Holds unsaved edits to a synced channel list.
 *
 * The first edit pins the list it started from, so a background refetch cannot swap in a newer
 * etag and turn a conflicting save into a silent overwrite. After a 412 the edits stay in place
 * until the user saves over the newer list or loads it.
 */
export function useChannelListDraft<E>({
  current,
  apply,
  save,
  reload,
}: ChannelListDraftOptions<E>) {
  const [draft, setDraft] = useState<{ base: ChannelList; edit: E } | null>(null);
  const [conflict, setConflict] = useState<ChannelListConflict | null>(null);

  const base = draft?.base ?? current;
  const savedIds = useMemo(() => (base ? normalizeChannelIds(base.channelIds) : []), [base]);
  const ids = useMemo(
    () => (draft ? apply(savedIds, draft.edit) : savedIds),
    [apply, draft, savedIds],
  );
  const isDirty = useMemo(
    () => draft !== null && ids.join("\n") !== savedIds.join("\n"),
    [draft, ids, savedIds],
  );

  const loadConflict = async () => {
    try {
      setConflict({ latest: await reload() });
    } catch {
      setConflict({ latest: null });
    }
  };

  const discard = () => {
    setDraft(null);
    setConflict(null);
  };

  /** Resolves to false when another device changed the list; other failures reject. */
  const saveOnto = async (target: ChannelList): Promise<boolean> => {
    if (!draft) {
      return true;
    }
    try {
      await save({
        channelIds: apply(normalizeChannelIds(target.channelIds), draft.edit),
        etag: target.etag,
      });
    } catch (error: unknown) {
      if (error instanceof GatewayProblemError && error.status === 412) {
        await loadConflict();
        return false;
      }
      throw error;
    }
    discard();
    return true;
  };

  return {
    isLoaded: base !== undefined,
    ids,
    edit: draft?.edit ?? null,
    isDirty,
    conflict,
    setEdit: (edit: E) => {
      if (base) {
        setDraft({ base, edit });
      }
    },
    /** Drops the edits; after a conflict this shows the reloaded list. */
    discard,
    recheckConflict: loadConflict,
    save: () => (draft && isDirty ? saveOnto(draft.base) : Promise.resolve(true)),
    /** Saves the edits onto the other device's list. */
    saveOverConflict: () => (conflict?.latest ? saveOnto(conflict.latest) : Promise.resolve(false)),
  };
}
