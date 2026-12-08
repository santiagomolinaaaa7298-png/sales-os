"use client";
import Link from "next/link";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { signIn, signUp } from "./actions";

export function AuthForm({ mode, next }: { mode: "login" | "signup"; next?: string }) {
  const isLogin = mode === "login";
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-1">
          <div className="text-sm font-semibold tracking-tight">Sales OS</div>
          <h1 className="text-xl font-semibold">{isLogin ? "Iniciar sesión" : "Crea tu cuenta"}</h1>
        </div>
        <ActionForm action={isLogin ? signIn : signUp} className="space-y-4">
          <input type="hidden" name="next" value={next ?? ""} />
          {!isLogin && (
            <div className="space-y-1.5"><Label htmlFor="fullName">Nombre completo</Label>
              <Input id="fullName" name="fullName" autoComplete="name" required /></div>
          )}
          <div className="space-y-1.5"><Label htmlFor="email">Correo</Label>
            <Input id="email" name="email" type="email" autoComplete="email" required /></div>
          <div className="space-y-1.5"><Label htmlFor="password">Contraseña</Label>
            <Input id="password" name="password" type="password" minLength={8}
              autoComplete={isLogin ? "current-password" : "new-password"} required /></div>
          <SubmitButton className="w-full" pendingText="Un momento…">{isLogin ? "Iniciar sesión" : "Crear cuenta"}</SubmitButton>
        </ActionForm>
        <p className="text-center text-sm text-muted-foreground">
          {isLogin ? <>¿Nuevo integrante? <Link className="text-foreground underline" href="/signup">Recibe acceso aquí</Link></>
                   : <>¿Ya tienes cuenta? <Link className="text-foreground underline" href="/login">Inicia sesión</Link></>}
        </p>
      </div>
    </div>
  );
}
