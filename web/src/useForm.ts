import { useState } from "react";
import { ApiError } from "./api.ts";

/**
 * Basit form durumu: değerler, sunucudan gelen alan hataları ve genel hata mesajı.
 */
export function useForm<T extends object>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");

  const set = <K extends keyof T>(key: K, value: T[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => {
      if (!e[key as string]) return e;
      const { [key as string]: _removed, ...rest } = e;
      return rest;
    });
  };

  /** <Input {...bind("name")} /> */
  const bind = (key: keyof T & string) => ({
    value: String(values[key] ?? ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => set(key, e.target.value as T[typeof key]),
    invalid: Boolean(errors[key]),
  });

  const handleError = (err: unknown, prefix = "") => {
    if (err instanceof ApiError) {
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(err.fields)) fields[prefix && k.startsWith(prefix) ? k.slice(prefix.length) : k] = v;
      setErrors(fields);
      setFormError(err.message);
    } else {
      setFormError("Beklenmeyen bir hata oluştu");
    }
  };

  const reset = (next: T) => {
    setValues(next);
    setErrors({});
    setFormError("");
  };

  return { values, set, bind, errors, formError, setFormError, handleError, reset };
}
