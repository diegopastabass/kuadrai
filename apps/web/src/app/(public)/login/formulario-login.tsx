"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signInWithEmailAndPassword, signOut } from "firebase/auth";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { authDelCliente } from "@/lib/firebase/client";
import { destinoTrasLogin } from "@/lib/auth/politica";
import { esperarIngreso, marcarIngreso, PantallaIngreso } from "@/components/ingreso/pantalla-ingreso";

const ERROR_GENERICO = "No pudimos iniciar sesión. Revisa tu correo y contraseña e inténtalo de nuevo.";

export function FormularioLogin() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [clave, setClave] = useState("");
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ingresando, setIngresando] = useState(false);

  // Next 16 guarda esta página oculta (con su estado) al navegar a la app; al
  // ocultarla corre esta limpieza. Así, al volver tras cerrar sesión, el
  // formulario está listo y no queda pegada la pantalla del logo.
  useEffect(
    () => () => {
      setIngresando(false);
      setCargando(false);
    },
    [],
  );

  async function ingresar() {
    if (cargando) return;
    if (!email.trim() || !clave) {
      setError("Ingresa tu correo y tu contraseña.");
      return;
    }
    setCargando(true);
    setError(null);
    const auth = authDelCliente();
    try {
      const credencial = await signInWithEmailAndPassword(auth, email.trim(), clave);
      const idToken = await credencial.user.getIdToken();
      const respuesta = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!respuesta.ok) throw new Error("sesion");
      setClave("");
      // Pantalla del logo mientras se prepara la app; la app la desvanece al entrar.
      const destino = destinoTrasLogin(params.get("next"));
      setIngresando(true);
      marcarIngreso();
      router.prefetch(destino);
      await esperarIngreso();
      router.replace(destino);
      router.refresh();
    } catch {
      // Mensaje genérico: no distinguimos "usuario no existe" de "clave mala".
      setError(ERROR_GENERICO);
      setCargando(false);
    } finally {
      // La sesión vive en la cookie HttpOnly; el SDK del navegador no la guarda.
      await signOut(auth).catch(() => undefined);
    }
  }

  return (
    <Stack gap={4} hAlign="stretch">
      {ingresando ? <PantallaIngreso fase="entra" /> : null}
      {error ?<Banner status="error" title={error} collapsible={false} /> : null}
      <TextInput
        label="Correo electrónico"
        type="email"
        autoComplete="email"
        inputMode="email"
        autoCapitalize="none"
        placeholder="nombre@empresa.cl"
        value={email}
        onChange={(v) => {
          setEmail(v);
          setError(null);
        }}
        isDisabled={cargando}
        size="lg"
      />
      <TextInput
        label="Contraseña"
        type="password"
        autoComplete="current-password"
        value={clave}
        onChange={(v) => {
          setClave(v);
          setError(null);
        }}
        onEnter={() => void ingresar()}
        isDisabled={cargando}
        size="lg"
      />
      <Button label="Ingresar" variant="primary" size="lg" isLoading={cargando} onClick={() => void ingresar()} />
      <Divider label="o" />
      <Stack gap={1} hAlign="stretch">
        <Button
          label="Continuar con Google"
          variant="secondary"
          size="lg"
          isDisabled
          tooltip="Disponible con el proyecto real"
        />
        <Text type="supporting" color="secondary" justify="center">
          Ingreso con Google: disponible con el proyecto real.
        </Text>
      </Stack>
    </Stack>
  );
}
