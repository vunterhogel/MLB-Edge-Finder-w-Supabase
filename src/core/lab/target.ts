/* The Trend Lab's target hit rate ("Clears 80%+"), shared by the Trends table and the Lab panel. Its own small module
   so the Lab panel itself can load only when a player is opened (2026-12-26). */
import { readLS } from "../../ui/kit";
export const LS_TARGET = "ef_lab_target_v1";
export const readTarget = (): number => { const t = Number(readLS(LS_TARGET, 0.8)); return t > 0 && t < 1 ? t : 0.8; };
