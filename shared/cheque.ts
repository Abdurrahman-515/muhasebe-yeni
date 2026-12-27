/** Çek ve senet durumları, işlemleri ve hangi işlemin hangi durumda yapılabileceği. */
export const CHEQUE_TYPES = { CEK: "Çek", SENET: "Senet" } as const;
export type ChequeType = keyof typeof CHEQUE_TYPES;

/** A: müşteriden alınan, V: bizim verdiğimiz */
export const CHEQUE_DIRECTIONS = { A: "Alınan", V: "Verilen" } as const;
export type ChequeDirection = keyof typeof CHEQUE_DIRECTIONS;

export const CHEQUE_STATUSES = {
  PORTFOY: "Portföyde",
  BANKADA: "Bankada, tahsilde",
  TAHSIL: "Tahsil edildi",
  CIRO: "Ciro edildi",
  KARSILIKSIZ: "Karşılıksız",
  ODENECEK: "Ödenecek",
  ODENDI: "Ödendi",
  IADE: "İade edildi",
} as const;
export type ChequeStatus = keyof typeof CHEQUE_STATUSES;

/** Parası henüz tahsil edilmemiş ya da ödenmemiş olanlar */
export const OPEN_STATUSES: ChequeStatus[] = ["PORTFOY", "BANKADA", "ODENECEK"];

interface ActionInfo {
  label: string;
  direction: ChequeDirection;
  from: ChequeStatus[];
  to: ChequeStatus;
  /** İşlemde seçilmesi gereken: kasa/banka, yalnızca banka ya da cari */
  needs?: "cash" | "bank" | "account";
  hint: string;
}

export const CHEQUE_ACTIONS = {
  BANKAYA_VER: {
    label: "Bankaya Ver", direction: "A", from: ["PORTFOY"], to: "BANKADA", needs: "bank",
    hint: "Tahsil edilmesi için bankaya verilir. Bakiyeler değişmez; para gelince \"Tahsil Et\" ile kapatın.",
  },
  TAHSIL_ET: {
    label: "Tahsil Et", direction: "A", from: ["PORTFOY", "BANKADA"], to: "TAHSIL", needs: "cash",
    hint: "Tutar seçtiğiniz kasa ya da banka hesabına girer.",
  },
  CIRO_ET: {
    label: "Ciro Et", direction: "A", from: ["PORTFOY"], to: "CIRO", needs: "account",
    hint: "Seçtiğiniz cariye ödeme yerine verilir; ona olan borcunuz azalır.",
  },
  IADE_ET: {
    label: "İade Et", direction: "A", from: ["PORTFOY", "BANKADA"], to: "IADE",
    hint: "Aldığınız cariye geri verilir; carinin borcu yeniden artar.",
  },
  KARSILIKSIZ: {
    label: "Karşılıksız", direction: "A", from: ["PORTFOY", "BANKADA", "CIRO"], to: "KARSILIKSIZ",
    hint: "Ödenmedi olarak işaretlenir; carinin borcu yeniden artar. Ciro edilmişse ciro ettiğiniz cariye borcunuz da geri gelir.",
  },
  ODE: {
    label: "Öde", direction: "V", from: ["ODENECEK"], to: "ODENDI", needs: "cash",
    hint: "Tutar seçtiğiniz kasa ya da banka hesabından çıkar.",
  },
  GERI_AL: {
    label: "Geri Alındı", direction: "V", from: ["ODENECEK"], to: "IADE",
    hint: "Verdiğiniz cariden geri alınır; cariye borcunuz yeniden artar.",
  },
} as const satisfies Record<string, ActionInfo>;
export type ChequeAction = keyof typeof CHEQUE_ACTIONS;
export const chequeAction = (key: ChequeAction): ActionInfo => CHEQUE_ACTIONS[key];

export const actionsFor = (direction: ChequeDirection, status: ChequeStatus): ChequeAction[] =>
  (Object.keys(CHEQUE_ACTIONS) as ChequeAction[]).filter((k) => {
    const a = chequeAction(k);
    return a.direction === direction && a.from.includes(status);
  });

/** Geçmiş listesindeki adlar */
export const CHEQUE_MOVEMENT_LABELS: Record<ChequeAction | "GIRIS", string> = {
  GIRIS: "Kayıt", BANKAYA_VER: "Bankaya verildi", TAHSIL_ET: "Tahsil edildi", CIRO_ET: "Ciro edildi",
  IADE_ET: "Cariye iade edildi", KARSILIKSIZ: "Karşılıksız çıktı", ODE: "Ödendi", GERI_AL: "Cariden geri alındı",
};
