import { CHEQUE_STATUSES, type ChequeStatus } from "../../../shared/cheque.ts";
import { Badge } from "./ui.tsx";

const TONES = {
  PORTFOY: "blue", BANKADA: "blue", ODENECEK: "blue", TAHSIL: "green", ODENDI: "green", CIRO: "slate", IADE: "slate", KARSILIKSIZ: "red",
} as const;

export function ChequeStatusBadge({ status }: { status: ChequeStatus }) {
  return <Badge tone={TONES[status]}>{CHEQUE_STATUSES[status]}</Badge>;
}
