"use client";

import { useState, useTransition } from "react";
import { esRutValido } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { buscarRazonSocial, confirmarRazonSocial } from "@/lib/data/razon-social/acciones";
import {
  ETIQUETA_FUENTE,
  MENSAJES_RAZON_SOCIAL,
  type ResultadoBuscarRazonSocial,
  type ResultadoConfirmarRazonSocial,
} from "@/lib/data/razon-social/tipos";
import { formatearRutEnEscritura } from "./formato-rut";

export interface RazonSocialConfirmada {
  contraparteId: string;
  razonSocial: string;
}

const SIN_RESULTADO = "No la encontramos en tus datos: escríbela tal como aparece en el SII";

function etiquetaConfianza(confianza: number): string {
  const nivel = confianza >= 80 ? "alta" : confianza >= 50 ? "media" : "baja";
  return `Confianza ${nivel} (${confianza} %)`;
}

/**
 * Paso "¿A quién le emites?": busca la RAZÓN SOCIAL (no el nombre de fantasía)
 * por RUT en los datos propios del usuario, la muestra como sugerencia con su
 * fuente, confianza y avisos, y SIEMPRE pide confirmarla (editable) antes de
 * usarla. Sin resultado, deja escribirla y también pide confirmación.
 */
export function BuscadorRazonSocial({ onConfirmada }: { onConfirmada?: (c: RazonSocialConfirmada) => void }) {
  const [rut, setRut] = useState("");
  const [errorRut, setErrorRut] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState<ResultadoBuscarRazonSocial | null>(null);
  const [nombre, setNombre] = useState("");
  const [errorNombre, setErrorNombre] = useState<string | null>(null);
  const [confirmacion, setConfirmacion] = useState<ResultadoConfirmarRazonSocial | null>(null);
  const [buscando, iniciarBusqueda] = useTransition();
  const [confirmando, iniciarConfirmacion] = useTransition();

  function cambiarRut(valor: string) {
    setRut(formatearRutEnEscritura(valor));
    setErrorRut(null);
    // Un RUT distinto invalida la sugerencia y la confirmación anteriores.
    setBusqueda(null);
    setConfirmacion(null);
    setNombre("");
    setErrorNombre(null);
  }

  function buscar() {
    if (!esRutValido(rut)) {
      setErrorRut(MENSAJES_RAZON_SOCIAL.rutInvalido);
      return;
    }
    setConfirmacion(null);
    iniciarBusqueda(async () => {
      const r = await buscarRazonSocial({ rut });
      setBusqueda(r);
      if (!r.ok) {
        if (r.campo === "rut") setErrorRut(r.mensaje);
        return;
      }
      setNombre(r.encontrado ? r.resultado.razonSocial : "");
    });
  }

  function confirmar() {
    const limpio = nombre.trim();
    if (limpio.length < 2) {
      setErrorNombre(MENSAJES_RAZON_SOCIAL.razonSocialInvalida);
      return;
    }
    setErrorNombre(null);
    iniciarConfirmacion(async () => {
      const r = await confirmarRazonSocial({ rut, razonSocial: limpio });
      setConfirmacion(r);
      if (r.ok) {
        setNombre(r.razonSocial);
        onConfirmada?.({ contraparteId: r.contraparteId, razonSocial: r.razonSocial });
      } else if (r.campo === "razonSocial") {
        setErrorNombre(r.mensaje);
      } else if (r.campo === "rut") {
        setErrorRut(r.mensaje);
      }
    });
  }

  const listo = busqueda?.ok === true;
  const sugerencia = busqueda?.ok && busqueda.encontrado ? busqueda.resultado : null;
  const confirmada = confirmacion?.ok === true;

  return (
    <Stack gap={4} hAlign="stretch">
      <Stack direction="horizontal" gap={3} vAlign="end" wrap="wrap">
        <TextInput
          label="RUT de la empresa"
          description="Con dígito verificador. Ej.: 76.543.210-3"
          htmlName="rut"
          inputMode="text"
          autoComplete="off"
          autoCapitalize="characters"
          placeholder="12.345.678-9"
          value={rut}
          onChange={cambiarRut}
          onEnter={buscar}
          status={errorRut ? { type: "error", message: errorRut } : undefined}
          isReadOnly={buscando || confirmando}
          controlClassName="k-num"
          isRequired
        />
        <Button label="Buscar razón social" variant="secondary" onClick={buscar} isLoading={buscando} isDisabled={confirmando} />
      </Stack>

      {/* Región viva siempre montada: el lector de pantalla anuncia sugerencias, avisos y confirmaciones. */}
      <Stack gap={3} role="status" aria-live="polite">
        {busqueda && !busqueda.ok && busqueda.campo !== "rut" ? <Banner status="error" title={busqueda.mensaje} collapsible={false} /> : null}
        {sugerencia ? (
          <Banner
            status={sugerencia.avisos.length > 0 ? "warning" : "success"}
            title={`Sugerencia: ${sugerencia.razonSocial}`}
            description={`Fuente: ${ETIQUETA_FUENTE[sugerencia.fuente]} · ${etiquetaConfianza(sugerencia.confianza)}. Revísala y confírmala antes de emitir.`}
            collapsible={false}
          >
            {sugerencia.avisos.length > 0 ? (
              <List listStyle="disc">
                {sugerencia.avisos.map((a) => (
                  <ListItem key={a} label={a} />
                ))}
              </List>
            ) : null}
          </Banner>
        ) : null}
        {busqueda?.ok && !busqueda.encontrado ? <Banner status="info" title={SIN_RESULTADO} collapsible={false} /> : null}
        {confirmacion ? (
          <Banner
            status={confirmacion.ok ? "success" : "error"}
            title={confirmacion.mensaje}
            description={confirmacion.ok ? `Razón social: ${confirmacion.razonSocial}` : undefined}
            collapsible={false}
          />
        ) : null}
      </Stack>

      {listo ? (
        <Stack gap={3} hAlign="stretch">
          <TextInput
            label="Razón social"
            description="Tal como aparece en el SII, con su sufijo legal (SpA, Ltda., S.A., E.I.R.L.). No uses el nombre de fantasía."
            htmlName="razonSocial"
            autoComplete="off"
            placeholder="COMERCIAL EJEMPLO SPA"
            value={nombre}
            onChange={(v) => {
              setNombre(v);
              setErrorNombre(null);
              setConfirmacion(null);
            }}
            status={errorNombre ? { type: "error", message: errorNombre } : undefined}
            isReadOnly={confirmando}
            isRequired
          />
          <Stack direction="horizontal" gap={3} vAlign="center" wrap="wrap">
            <Button label="Confirmar razón social" variant="primary" onClick={confirmar} isLoading={confirmando} isDisabled={buscando || confirmada} />
            {confirmada ? <Text color="secondary">✓ Confirmada</Text> : null}
          </Stack>
        </Stack>
      ) : null}
    </Stack>
  );
}
