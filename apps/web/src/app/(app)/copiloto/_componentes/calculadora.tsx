"use client";

import { useState } from "react";
import { clp, formatearClp } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { List, ListItem } from "@astryxdesign/core/List";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Stack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { ANIOS_CALCULADORA, MONTO_MAXIMO, MontoInvalido, calcularBoleta, type ModoCalculo, type ResultadoCalculo } from "@/lib/data/copiloto/calculadora";

const pesos = (n: number) => formatearClp(clp(n));

function Cifra({ etiqueta, monto, destacada = false }: { etiqueta: string; monto: number; destacada?: boolean }) {
  return (
    <MetadataListItem label={etiqueta}>
      <Text size={destacada ? "2xl" : "base"} weight={destacada ? "bold" : "semibold"} hasTabularNumbers className="k-num">
        {pesos(monto)}
      </Text>
    </MetadataListItem>
  );
}

/** Año de la tabla más cercano al actual (2026–2028): desde 2028 la tasa queda en 17 %. */
function anioPorDefecto(anio: number | undefined): number {
  const primero = ANIOS_CALCULADORA[0];
  const ultimo = ANIOS_CALCULADORA[ANIOS_CALCULADORA.length - 1] ?? primero;
  return anio === undefined ? primero : Math.min(Math.max(anio, primero), ultimo);
}

/** Calculadora bruto ↔ líquido: pura, en el navegador, con la tabla de la Ley 21.133. */
export function Calculadora({ anioInicial }: { anioInicial?: number | undefined }) {
  const [modo, setModo] = useState<ModoCalculo>("desde_liquido");
  const [monto, setMonto] = useState<number>(500_000);
  const [anio, setAnio] = useState<number>(anioPorDefecto(anioInicial));
  const [conRetencion, setConRetencion] = useState(true);

  let resultado: ResultadoCalculo | null = null;
  let error: string | null = null;
  try {
    resultado = calcularBoleta({ modo, monto, anio, conRetencion });
  } catch (e) {
    error = e instanceof MontoInvalido ? e.message : "No pudimos calcular con ese monto.";
  }

  return (
    <Card padding={4}>
      <Stack gap={4}>
        <SegmentedControl label="Qué quieres calcular" value={modo} onChange={(v) => setModo(v as ModoCalculo)} layout="fill">
          <SegmentedControlItem value="desde_liquido" label="Quiero recibir…" />
          <SegmentedControlItem value="desde_bruto" label="Boleteo por…" />
        </SegmentedControl>

        <NumberInput
          label={modo === "desde_liquido" ? "¿Cuánto quieres que te quede líquido?" : "¿Por cuánto boleteas (bruto)?"}
          description="En pesos, sin decimales."
          value={monto}
          onChange={setMonto}
          min={0}
          max={MONTO_MAXIMO}
          isIntegerOnly
          units="CLP"
          formatValue={(v) => v.toLocaleString("es-CL")}
        />

        <Stack gap={2}>
          <Text type="supporting">Año de emisión de la boleta</Text>
          <SegmentedControl label="Año de emisión" value={String(anio)} onChange={(v) => setAnio(Number(v))}>
            {ANIOS_CALCULADORA.map((a) => (
              <SegmentedControlItem key={a} value={String(a)} label={String(a)} />
            ))}
          </SegmentedControl>
        </Stack>

        <Switch
          label="Mi cliente me retiene"
          description="Empresas, instituciones públicas y contribuyentes con contabilidad retienen. Si no, pagas tú el PPM."
          value={conRetencion}
          onChange={setConRetencion}
        />

        {error ? <Banner status="error" title={error} collapsible={false} /> : null}

        {resultado ? (
          <Stack gap={4} aria-live="polite">
            <Heading level={3}>{modo === "desde_liquido" ? `Boletea por ${pesos(resultado.bruto)}` : `Te quedan ${pesos(resultado.liquido)} líquidos`}</Heading>
            <MetadataList label={{ position: "start", width: 160 }}>
              <Cifra etiqueta="Bruto de la boleta" monto={resultado.bruto} destacada={modo === "desde_liquido"} />
              <Cifra etiqueta={conRetencion ? "Retención (la paga tu cliente)" : "PPM (lo pagas tú en el F29)"} monto={resultado.retencion} />
              <Cifra etiqueta="Líquido" monto={resultado.liquido} destacada={modo === "desde_bruto"} />
              <Cifra etiqueta="Te transfiere tu cliente" monto={resultado.aRecibir} />
              {!conRetencion ? <Cifra etiqueta="Aparta en tu bolsa de impuestos" monto={resultado.aApartar} /> : null}
            </MetadataList>
            {modo === "desde_liquido" ? (
              <Text type="supporting" color="secondary">
                {resultado.diferencia > 0
                  ? `Por el redondeo al peso te quedan ${pesos(resultado.diferencia)} más de lo que pediste.`
                  : "Calza exacto: con ese bruto te queda justo lo que pediste (un peso menos de bruto ya no alcanza)."}
              </Text>
            ) : null}
            <Stack gap={1}>
              <Text weight="semibold">Cómo lo calculamos</Text>
              <List density="compact" listStyle="decimal">
                {resultado.formula.map((paso) => (
                  <ListItem key={paso} label={<Text type="supporting">{paso}</Text>} />
                ))}
              </List>
              <Text type="supporting" color="secondary">{`Fuente: ${resultado.fuente}.`}</Text>
            </Stack>
          </Stack>
        ) : null}
      </Stack>
    </Card>
  );
}
