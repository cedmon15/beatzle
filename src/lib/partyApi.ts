import type {
  PartyGameMode,
  PartyKitMode,
  PartySeconds,
  RedactedPartyRoom,
} from "../game/partyTypes";
import { post, request } from "./versusApi";

// Typed fetch wrappers for the Beat Party backend. Reuses the versus request
// helpers (same-origin /api/*, shared serverNow clock offset, ApiError). Beat
// Party is invite-link only — there is no queue endpoint.

export interface CreatePartyOpts {
  token: string;
  name: string;
  /** Omitted by older callers — the server reads that as "tournament". */
  gameMode?: PartyGameMode;
  kitMode: PartyKitMode;
  /** Build timer (tournament) or turn timer (telephone) — different ladders. */
  buildSeconds: PartySeconds;
  kitSize?: number;
  picksPerPlayer?: number;
}

export function createParty(
  opts: CreatePartyOpts
): Promise<{ roomId: string; room: RedactedPartyRoom }> {
  return post("party", { ...opts });
}

export function getParty(
  id: string,
  token: string | null
): Promise<{ room: RedactedPartyRoom }> {
  const params = new URLSearchParams({ id });
  if (token) params.set("token", token);
  return request(`party?${params}`);
}

export type PartyActionMsg =
  | { action: "join"; name: string }
  | { action: "start" }
  | { action: "pick"; sound: string }
  | { action: "submit"; pattern: string; bpm: number }
  | { action: "vote"; heat: number; seat: number }
  | { action: "unvote"; heat: number }
  | { action: "forceVote" }
  // Telephone only.
  | { action: "listen" }
  | { action: "revealNext" }
  | { action: "leave" };

export function partyAction(
  roomId: string,
  token: string,
  action: PartyActionMsg
): Promise<{ room: RedactedPartyRoom }> {
  return post("party-action", { roomId, token, ...action });
}
