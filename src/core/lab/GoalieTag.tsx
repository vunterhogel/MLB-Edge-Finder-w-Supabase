/* Tonight's opposing goalie under a row's Opp D rank (NHL). Green = a weaker goalie than league average by the
   model's save %, red = a stronger one; "exp" until his team confirms him, "BU" when he's the backup. */
import React from "react";
import { cx } from "../../ui/kit";
import { goalieShort, goalieText, goalieTone } from "./goalie";
import type { OppGoalie } from "./goalie";

export function GoalieTag({ g, inline = false }: { g: OppGoalie | null | undefined; inline?: boolean }) {
  if (!g) return null;
  const title = `Opposing goalie: ${goalieText(g)}`;
  return inline
    ? <span className={cx("nw", goalieTone(g))} title={title}>G {goalieShort(g)}</span>
    : <div className={cx("note nw g-tag", goalieTone(g))} title={title}>G {goalieShort(g)}</div>;
}
/** the Opp D cell's tooltip with the goalie added */
export const withGoalie = (text: string, g: OppGoalie | null | undefined, empty: string) =>
  [text || (g ? "" : empty), g ? `Opposing goalie: ${goalieText(g)}` : ""].filter(Boolean).join(". ");
