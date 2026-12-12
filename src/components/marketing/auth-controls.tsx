"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import { ArrowRight, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { FcGoogle } from "react-icons/fc";
import styles from "./account.module.css";

export function EmailField({ id = "email", ...props }: ComponentProps<"input">) {
  return (
    <div className={styles.field}>
      <label htmlFor={id}>Email</label>
      <input id={id} name="email" type="email" autoComplete="email" placeholder="you@example.com" required {...props} />
    </div>
  );
}

export function PasswordField({ confirm, newPassword, children, ...props }: ComponentProps<"input"> & {
  newPassword?: boolean;
  confirm?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const id = confirm ? "confirmPassword" : "password";
  const label = confirm ? "Confirm password" : "Password";
  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        <label htmlFor={id}>{label}</label>
        {children}
      </div>
      <div className={styles.input}>
        <input id={id} name={id} type={visible ? "text" : "password"} required
          autoComplete={newPassword ? "new-password" : "current-password"} {...props} />
        <button type="button" aria-label={`${visible ? "Hide" : "Show"} ${confirm ? "confirmation " : ""}password`}
          onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff size={19} aria-hidden /> : <Eye size={19} aria-hidden />}
        </button>
      </div>
    </div>
  );
}

export function Action({ busy, pending, children, outline, disabled, ...props }: ComponentProps<"button"> & {
  busy: boolean;
  pending: string;
  outline?: boolean;
}) {
  return (
    <button type="submit" className={`${styles.action} ${outline ? styles.outline : ""}`}
      disabled={busy || disabled} aria-busy={busy} {...props}>
      {busy ? <LoaderCircle aria-hidden size={19} className={styles.spinner} /> : null}
      <span aria-live="polite">{busy ? pending : children}</span>
      {!busy && !outline && <ArrowRight aria-hidden size={18} />}
    </button>
  );
}

export function AuthForm({ onGoogle, googleBusy, googleDisabled, busy, error, children, onSubmit }: {
  onGoogle: () => void;
  googleBusy: boolean;
  googleDisabled?: boolean;
  busy: boolean;
  error: string;
  children: ReactNode;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
}) {
  return (
    <form className={styles.form} onSubmit={onSubmit}>
      {error && <div role="alert" className={styles.error}>{error}</div>}
      <fieldset className={styles.fields} disabled={busy}>
        <Action type="button" outline busy={googleBusy} pending="Opening Google…" onClick={onGoogle} disabled={googleDisabled}>
          <span className="flex items-center gap-3"><FcGoogle size={21} aria-hidden /> Continue with Google</span>
        </Action>
        <div className={styles.separator}>or use your email</div>
        {children}
      </fieldset>
    </form>
  );
}
