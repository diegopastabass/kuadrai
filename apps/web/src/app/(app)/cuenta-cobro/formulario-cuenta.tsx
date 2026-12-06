"use client";

import { startTransition, useActionState, useState } from "react";
import { esRutValido } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Link } from "@astryxdesign/core/Link";
import { Selector } from "@astryxdesign/core/Selector";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { registrarCuentaCobro } from "@/lib/data/cuenta-cobro/acciones";
import { BANCOS, CODIGO_BANCO_ESTADO } from "@/lib/data/cuenta-cobro/bancos";
import {
  ESTADO_INICIAL_CUENTA_COBRO,
  ETIQUETAS_TIPO_CUENTA,
  limpiarNumeroCuenta,
  MAX_DIGITOS_CUENTA,
  MAX_DIGITOS_CUENTA_BANCO_ESTADO,
  MIN_DIGITOS_CUENTA,
  URL_REAUTENTICAR,
  type CampoCuenta,
  type EstadoCuentaCobro,
} from "@/lib/data/cuenta-cobro/esquemas";

const OPCIONES_BANCO = BANCOS.map((b) => ({ value: b.codigo, label: b.nombre }));
const OPCIONES_TIPO = (Object.keys(ETIQUETAS_TIPO_CUENTA) as Array<keyof typeof ETIQUETAS_TIPO_CUENTA>).map((t) => ({
  value: t,
  label: ETIQUETAS_TIPO_CUENTA[t].opcion,
}));

/** Aviso con el link para volver a iniciar sesión (reautenticación reciente, ADR-0008). */
export function AvisoReautenticar({ mensaje }: { mensaje: string }) {
  return (
    <Banner status="warning" role="alert" title={mensaje} collapsible={false}>
      <Link href={URL_REAUTENTICAR} color="primary" hasUnderline>
        Volver a iniciar sesión
      </Link>
    </Banner>
  );
}

/**
 * Formulario de la cuenta de cobro. Avisa en el navegador lo que puede; el
 * servidor valida todo de nuevo. Tras guardar se borran los campos: la cuenta
 * no queda en la pantalla.
 */
export function FormularioCuenta({ hayCuenta }: { hayCuenta: boolean }) {
  const [bancoCodigo, setBancoCodigo] = useState<string | undefined>(undefined);
  const [tipoCuenta, setTipoCuenta] = useState<string | undefined>(undefined);
  const [numeroCuenta, setNumeroCuenta] = useState("");
  const [titularNombre, setTitularNombre] = useState("");
  const [titularRut, setTitularRut] = useState("");
  const [errorLocal, setErrorLocal] = useState<Partial<Record<CampoCuenta, string>>>({});
  const [estado, accion, enviando] = useActionState(async (previo: EstadoCuentaCobro, entrada: unknown) => {
    const r = await registrarCuentaCobro(previo, entrada);
    if (r.estado === "ok") {
      // Al guardar, se limpia el formulario para no dejar la cuenta visible.
      setNumeroCuenta("");
      setTitularNombre("");
      setTitularRut("");
      setBancoCodigo(undefined);
      setTipoCuenta(undefined);
    }
    return r;
  }, ESTADO_INICIAL_CUENTA_COBRO);

  const porCampo = { ...(estado.estado === "error" ? estado.porCampo : undefined), ...errorLocal };
  const status = (campo: CampoCuenta) => (porCampo[campo] ? { type: "error" as const, message: porCampo[campo] } : undefined);
  const maxDigitos = bancoCodigo === CODIGO_BANCO_ESTADO ? MAX_DIGITOS_CUENTA_BANCO_ESTADO : MAX_DIGITOS_CUENTA;

  function enviar() {
    const errores: Partial<Record<CampoCuenta, string>> = {};
    const numero = limpiarNumeroCuenta(numeroCuenta);
    if (!bancoCodigo) errores.bancoCodigo = "Elige tu banco.";
    if (!tipoCuenta) errores.tipoCuenta = "Elige el tipo de cuenta.";
    if (!/^\d+$/.test(numero)) errores.numeroCuenta = "Escribe el número de cuenta solo con dígitos.";
    else if (numero.length < MIN_DIGITOS_CUENTA || numero.length > maxDigitos) {
      errores.numeroCuenta = `El número de cuenta debe tener entre ${MIN_DIGITOS_CUENTA} y ${maxDigitos} dígitos.`;
    }
    if (titularNombre.trim().length < 3) errores.titularNombre = "Escribe el nombre del titular como aparece en el banco.";
    if (!esRutValido(titularRut)) errores.titularRut = "El RUT no es válido: revisa el dígito verificador.";
    setErrorLocal(errores);
    if (Object.keys(errores).length > 0) return;
    startTransition(() => accion({ bancoCodigo, tipoCuenta, numeroCuenta: numero, titularNombre, titularRut }));
  }

  return (
    <Stack gap={4} hAlign="stretch">
      {estado.estado === "reautenticar" ? <AvisoReautenticar mensaje={estado.mensaje} /> : null}
      {estado.estado === "error" ? <Banner status="error" role="alert" title={estado.mensaje} collapsible={false} /> : null}
      {estado.estado === "ok" ? <Banner status="success" role="status" title={estado.mensaje} collapsible={false} /> : null}
      <Stack direction="horizontal" gap={3} wrap="wrap">
        <Selector
          label="Banco"
          placeholder="Elige tu banco"
          options={OPCIONES_BANCO}
          value={bancoCodigo}
          onChange={(v) => setBancoCodigo(v ?? undefined)}
          size="lg"
          isRequired
          status={status("bancoCodigo")}
        />
        <Selector
          label="Tipo de cuenta"
          placeholder="Elige el tipo"
          options={OPCIONES_TIPO}
          value={tipoCuenta}
          onChange={(v) => setTipoCuenta(v ?? undefined)}
          size="lg"
          isRequired
          status={status("tipoCuenta")}
        />
      </Stack>
      <TextInput
        label="Número de cuenta"
        description={`Solo dígitos, hasta ${maxDigitos}.`}
        inputMode="numeric"
        autoComplete="off"
        hasAutoCorrect={false}
        hasSpellCheck={false}
        value={numeroCuenta}
        onChange={setNumeroCuenta}
        size="lg"
        isRequired
        isReadOnly={enviando}
        status={status("numeroCuenta")}
      />
      <TextInput
        label="Nombre del titular"
        description="Como aparece en tu banco. La cuenta tiene que estar a tu nombre."
        autoComplete="name"
        value={titularNombre}
        onChange={setTitularNombre}
        size="lg"
        isRequired
        isReadOnly={enviando}
        status={status("titularNombre")}
      />
      <TextInput
        label="RUT del titular"
        description="Tu RUT, con dígito verificador. Por ejemplo: 12.345.678-5."
        autoComplete="off"
        hasAutoCorrect={false}
        value={titularRut}
        onChange={setTitularRut}
        size="lg"
        isRequired
        isReadOnly={enviando}
        status={status("titularRut")}
      />
      <Text type="supporting" color="secondary">
        Guardamos estos datos cifrados. La pyme que te paga nunca los ve: solo ve el banco y los últimos 4 dígitos.
      </Text>
      <Stack hAlign="start">
        <Button label={hayCuenta ? "Reemplazar mi cuenta" : "Guardar mi cuenta"} variant="primary" size="lg" isLoading={enviando} onClick={enviar} />
      </Stack>
    </Stack>
  );
}
