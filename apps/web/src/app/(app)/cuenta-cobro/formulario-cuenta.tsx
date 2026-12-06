"use client";

import { startTransition, useActionState, useState } from "react";
import { esRutValido } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Grid } from "@astryxdesign/core/Grid";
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
  textoCuenta,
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

  // Vista previa: lo mismo que verá la pyme (banco, tipo y últimos 4), nunca el número completo.
  const banco = BANCOS.find((b) => b.codigo === bancoCodigo);
  const digitos = limpiarNumeroCuenta(numeroCuenta);
  const vistaPrevia =
    banco && tipoCuenta && digitos.length >= MIN_DIGITOS_CUENTA && /^\d+$/.test(digitos)
      ? textoCuenta({
          bancoNombre: banco.nombre,
          ultimos4: digitos.slice(-4),
          tipoEtiqueta: ETIQUETAS_TIPO_CUENTA[tipoCuenta as keyof typeof ETIQUETAS_TIPO_CUENTA].corta,
        })
      : null;

  return (
    <Stack gap={5} hAlign="stretch">
      {estado.estado === "reautenticar" ? <AvisoReautenticar mensaje={estado.mensaje} /> : null}
      {estado.estado === "error" ? <Banner status="error" role="alert" title={estado.mensaje} collapsible={false} /> : null}
      {estado.estado === "ok" ? <Banner status="success" role="status" title={estado.mensaje} collapsible={false} /> : null}

      <Grid columns={{ minWidth: 200, max: 2 }} gap={4}>
        <Selector
          label="Banco"
          placeholder="Elige tu banco"
          options={OPCIONES_BANCO}
          value={bancoCodigo}
          onChange={(v) => setBancoCodigo(v ?? undefined)}
          isRequired
          isReadOnly={enviando}
          status={status("bancoCodigo")}
        />
        <Selector
          label="Tipo de cuenta"
          placeholder="Elige el tipo"
          options={OPCIONES_TIPO}
          value={tipoCuenta}
          onChange={(v) => setTipoCuenta(v ?? undefined)}
          isRequired
          isReadOnly={enviando}
          status={status("tipoCuenta")}
        />
      </Grid>
      <TextInput
        label="Número de cuenta"
        description={`Solo dígitos, hasta ${maxDigitos}.`}
        inputMode="numeric"
        autoComplete="off"
        hasAutoCorrect={false}
        hasSpellCheck={false}
        value={numeroCuenta}
        onChange={setNumeroCuenta}
        isRequired
        isReadOnly={enviando}
        status={status("numeroCuenta")}
      />
      <Grid columns={{ minWidth: 200, max: 2 }} gap={4}>
        <TextInput
          label="Nombre del titular"
          description="Como aparece en tu banco."
          autoComplete="name"
          value={titularNombre}
          onChange={setTitularNombre}
          isRequired
          isReadOnly={enviando}
          status={status("titularNombre")}
        />
        <TextInput
          label="RUT del titular"
          description="Con dígito verificador, por ejemplo 12.345.678-5."
          autoComplete="off"
          hasAutoCorrect={false}
          hasSpellCheck={false}
          value={titularRut}
          onChange={setTitularRut}
          isRequired
          isReadOnly={enviando}
          status={status("titularRut")}
        />
      </Grid>

      <Card variant="muted" padding={4}>
        <Stack gap={1}>
          <Text type="label">Así verá tu cuenta la pyme</Text>
          {vistaPrevia ? (
            <Text className="k-num" hasTabularNumbers>
              {vistaPrevia}
            </Text>
          ) : (
            <Text type="supporting">Elige banco y tipo, y escribe el número para ver la vista previa.</Text>
          )}
        </Stack>
      </Card>

      <Stack hAlign="start">
        <Button label={hayCuenta ? "Reemplazar mi cuenta" : "Guardar mi cuenta"} variant="primary" size="lg" isLoading={enviando} onClick={enviar} />
      </Stack>
    </Stack>
  );
}
