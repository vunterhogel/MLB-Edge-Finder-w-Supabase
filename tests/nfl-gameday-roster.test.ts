// ESPN's gameday roster (posted ~90 minutes before kickoff): didNotPlay marks the inactives, starter ESPN's starters.
// Display only on the Slate; the model's players are still the depth chart plus the injury report.
import test from "node:test";
import assert from "node:assert/strict";
import { parseGameRoster } from "../src/sports/nfl/data";

test("gameday roster: inactives and starters by ESPN id; nothing posted yet is null", () => {
  const r = parseGameRoster({ entries: [
    { playerId: 3918298, displayName: "Brissett", starter: true, didNotPlay: false, active: false },
    { playerId: 4046537, displayName: "Hamilton", starter: false, didNotPlay: true, active: false },
    { playerId: 17, displayName: "Backup", starter: false, didNotPlay: false, active: false },
  ] });
  assert.deepEqual(r!.inactive, [{ id: "4046537", name: "Hamilton" }]);
  assert.deepEqual(r!.starters, ["3918298"]);
  assert.equal(parseGameRoster({ entries: [] }), null);
  assert.equal(parseGameRoster(null), null);
});
