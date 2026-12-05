"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@astryxdesign/core/Button";

export function BotonCerrarSesion() {
  const router = useRouter();
  const [cargando, setCargando] = useState(false);

  async function cerrar() {
    setCargando(true);
    try {
      await fetch("/api/session", { method: "DELETE", credentials: "same-origin", cache: "no-store" });
    } catch {
      // Aunque falle la red, llevamos a la persona al login.
    }
    router.replace("/login");
    router.refresh();
  }

  return <Button label="Cerrar sesión" variant="secondary" isLoading={cargando} onClick={() => void cerrar()} />;
}
