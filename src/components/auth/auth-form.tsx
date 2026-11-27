"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { GlobeIcon, ShieldCheckIcon } from "lucide-react";
import { authClient } from "@/lib/auth/auth-client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

interface AuthFormProps {
  mode: "login" | "register";
  initialTwoFactor?: boolean;
}

export function AuthForm({ mode, initialTwoFactor = false }: AuthFormProps) {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [totpCode, setTotpCode] = React.useState("");
  const [needsTwoFactor, setNeedsTwoFactor] = React.useState(initialTwoFactor);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<{
    name?: string;
    email?: string;
    password?: string;
    totp?: string;
  }>({});

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (needsTwoFactor) {
      if (!/^\d{6}$/.test(totpCode.trim())) {
        setFieldErrors({ totp: "Enter the 6-digit authenticator code." });
        return;
      }
      setFieldErrors({});
      setIsSubmitting(true);
      try {
        const res = await authClient.twoFactor.verifyTotp({
          code: totpCode.trim(),
          trustDevice: true,
        });
        if (res.error) {
          setErrorMessage(res.error.message ?? "Invalid verification code.");
          return;
        }
        router.push("/");
        router.refresh();
      } catch {
        setErrorMessage("Unable to verify code. Try again.");
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    const nextErrors: typeof fieldErrors = {};
    if (mode === "register" && name.trim().length < 2) {
      nextErrors.name = "Enter your full name (at least 2 characters).";
    }
    if (!email.trim().includes("@")) {
      nextErrors.email = "Enter a valid email address.";
    }
    if (password.length < 12) {
      nextErrors.password = "Password must be at least 12 characters.";
    }
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    try {
      if (mode === "register") {
        const res = await authClient.signUp.email({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          password,
        });
        if (res.error) {
          setErrorMessage(
            res.error.message ?? "Unable to create account. Verify your details and try again.",
          );
          return;
        }
        router.push("/");
        router.refresh();
      } else {
        const res = await authClient.signIn.email({
          email: email.trim().toLowerCase(),
          password,
        });
        if (res.error) {
          setErrorMessage("Invalid email or password.");
          return;
        }
        const data = res.data as { twoFactorRedirect?: boolean } | null;
        if (data?.twoFactorRedirect) {
          setNeedsTwoFactor(true);
          return;
        }
        router.push("/");
        router.refresh();
      }
    } catch {
      setErrorMessage("Authentication request failed. Check your connection and try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10">
      <div className="flex w-full max-w-md flex-col gap-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-10 items-center justify-center rounded-lg border border-border bg-card">
            <GlobeIcon aria-hidden="true" className="size-5 text-primary" />
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-lg font-semibold tracking-tight text-foreground">
              Domyn
            </span>
            <p className="text-xs text-muted-foreground">
              One Dashboard. Every Domain. Fully Automated.
            </p>
          </div>
        </div>

        <Card className="border-border bg-card shadow-none">
          <CardHeader className="gap-1">
            <CardTitle className="text-lg font-semibold">
              {needsTwoFactor
                ? "Two-Factor Verification"
                : mode === "login"
                  ? "Sign in to Domyn"
                  : "Create your workspace"}
            </CardTitle>
            <CardDescription>
              {needsTwoFactor
                ? "Enter the 6-digit code from your authenticator app."
                : mode === "login"
                  ? "Access your domain infrastructure control plane."
                  : "Start managing registrars, Cloudflare DNS, and Vercel projects."}
            </CardDescription>
          </CardHeader>

          <form onSubmit={handleSubmit} noValidate>
            <CardContent className="flex flex-col gap-4">
              {errorMessage ? (
                <Alert variant="destructive">
                  <ShieldCheckIcon aria-hidden="true" />
                  <AlertTitle>Authentication notice</AlertTitle>
                  <AlertDescription>{errorMessage}</AlertDescription>
                </Alert>
              ) : null}

              {needsTwoFactor ? (
                <FieldGroup>
                  <Field data-invalid={Boolean(fieldErrors.totp)}>
                    <FieldLabel htmlFor="totp-code">Authenticator code</FieldLabel>
                    <Input
                      id="totp-code"
                      name="totp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      spellCheck={false}
                      placeholder="123456…"
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      aria-invalid={Boolean(fieldErrors.totp)}
                    />
                    <FieldError>{fieldErrors.totp}</FieldError>
                  </Field>
                </FieldGroup>
              ) : (
                <FieldGroup className="gap-4">
                  {mode === "register" ? (
                    <Field data-invalid={Boolean(fieldErrors.name)}>
                      <FieldLabel htmlFor="auth-name">Full name</FieldLabel>
                      <Input
                        id="auth-name"
                        name="name"
                        type="text"
                        autoComplete="name"
                        placeholder="Alex Mercer…"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        aria-invalid={Boolean(fieldErrors.name)}
                      />
                      <FieldError>{fieldErrors.name}</FieldError>
                    </Field>
                  ) : null}

                  <Field data-invalid={Boolean(fieldErrors.email)}>
                    <FieldLabel htmlFor="auth-email">Work email</FieldLabel>
                    <Input
                      id="auth-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      spellCheck={false}
                      placeholder="you@company.com…"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      aria-invalid={Boolean(fieldErrors.email)}
                    />
                    <FieldError>{fieldErrors.email}</FieldError>
                  </Field>

                  <Field data-invalid={Boolean(fieldErrors.password)}>
                    <FieldLabel htmlFor="auth-password">Password</FieldLabel>
                    <Input
                      id="auth-password"
                      name="password"
                      type="password"
                      autoComplete={mode === "login" ? "current-password" : "new-password"}
                      placeholder="Minimum 12 characters…"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      aria-invalid={Boolean(fieldErrors.password)}
                    />
                    {mode === "register" ? (
                      <FieldDescription>
                        Use at least 12 characters (passphrases welcome).
                      </FieldDescription>
                    ) : null}
                    <FieldError>{fieldErrors.password}</FieldError>
                  </Field>
                </FieldGroup>
              )}
            </CardContent>

            <CardFooter className="mt-2 flex flex-col gap-3">
              <Button
                type="submit"
                className="domyn-pressable min-h-10 w-full"
                disabled={isSubmitting}
              >
                {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
                {needsTwoFactor
                  ? isSubmitting
                    ? "Verifying…"
                    : "Verify Code"
                  : mode === "login"
                    ? isSubmitting
                      ? "Signing in…"
                      : "Sign In"
                    : isSubmitting
                      ? "Creating workspace…"
                      : "Create Account"}
              </Button>

              <p className="text-center text-xs text-muted-foreground">
                {mode === "login" ? (
                  <>
                    New to Domyn?{" "}
                    <Link
                      href="/register"
                      className="font-medium text-foreground underline underline-offset-4 hover:text-primary"
                    >
                      Create an account
                    </Link>
                  </>
                ) : (
                  <>
                    Already have an account?{" "}
                    <Link
                      href="/login"
                      className="font-medium text-foreground underline underline-offset-4 hover:text-primary"
                    >
                      Sign in
                    </Link>
                  </>
                )}
              </p>
            </CardFooter>
          </form>
        </Card>
      </div>
    </div>
  );
}
