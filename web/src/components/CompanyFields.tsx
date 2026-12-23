import type { Company } from "../api.ts";
import { Field, Input } from "./ui.tsx";

export const emptyCompany: Company = {
  name: "",
  title: "",
  taxOffice: "",
  taxNumber: "",
  tradeRegistryNo: "",
  mersisNo: "",
  address: "",
  district: "",
  city: "",
  postalCode: "",
  country: "Türkiye",
  phone: "",
  email: "",
  website: "",
};

interface Props {
  bind: (key: keyof Company) => { value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; invalid: boolean };
  errors: Record<string, string>;
  disabled?: boolean;
  /** Kurulumda yalnızca temel alanlar gösterilir */
  compact?: boolean;
}

export function CompanyFields({ bind, errors, disabled, compact }: Props) {
  const f = (key: keyof Company) => ({ ...bind(key), disabled });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Firma adı *" error={errors.name} hint="Ekranlarda görünecek kısa ad">
        <Input autoFocus maxLength={100} {...f("name")} />
      </Field>
      <Field label="Ticari unvan" error={errors.title} hint="Faturada yazacak tam unvan">
        <Input maxLength={250} {...f("title")} />
      </Field>
      <Field label="Vergi dairesi" error={errors.taxOffice}>
        <Input maxLength={100} {...f("taxOffice")} />
      </Field>
      <Field label="Vergi no / T.C. kimlik no" error={errors.taxNumber}>
        <Input inputMode="numeric" maxLength={11} {...f("taxNumber")} />
      </Field>
      {!compact && (
        <>
          <Field label="Ticaret sicil no" error={errors.tradeRegistryNo}>
            <Input maxLength={50} {...f("tradeRegistryNo")} />
          </Field>
          <Field label="MERSİS no" error={errors.mersisNo}>
            <Input inputMode="numeric" maxLength={16} {...f("mersisNo")} />
          </Field>
        </>
      )}
      <Field label="Adres" error={errors.address} className="sm:col-span-2">
        <Input maxLength={500} {...f("address")} />
      </Field>
      <Field label="İlçe" error={errors.district}>
        <Input maxLength={100} {...f("district")} />
      </Field>
      <Field label="İl" error={errors.city}>
        <Input maxLength={100} {...f("city")} />
      </Field>
      {!compact && (
        <>
          <Field label="Posta kodu" error={errors.postalCode}>
            <Input maxLength={10} {...f("postalCode")} />
          </Field>
          <Field label="Ülke" error={errors.country}>
            <Input maxLength={100} {...f("country")} />
          </Field>
        </>
      )}
      <Field label="Telefon" error={errors.phone}>
        <Input type="tel" maxLength={50} {...f("phone")} />
      </Field>
      <Field label="E-posta" error={errors.email}>
        <Input type="email" maxLength={200} {...f("email")} />
      </Field>
      {!compact && (
        <Field label="Web sitesi" error={errors.website}>
          <Input maxLength={200} {...f("website")} />
        </Field>
      )}
    </div>
  );
}
