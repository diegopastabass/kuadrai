"use client";

import { useState } from "react";
import { Card } from "@astryxdesign/core/Card";
import { Stack } from "@astryxdesign/core/Stack";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import estilos from "./landing.module.css";

/** Ejemplo con datos 100 % sintéticos (RUT válido pero ficticio). */
const VISTAS = [
  {
    valor: "escribes",
    titulo: "Lo que escribes",
    pista: "El texto original",
    texto: "Págale a Camila Rojas, RUT 12.345.678-5,\n$450.000 a su cuenta 0012-3456-78.",
  },
  {
    valor: "ia",
    titulo: "Lo que ve la IA",
    pista: "Seudonimizado antes de salir",
    texto: "Págale a [PERSONA_1], RUT [RUT_1],\n$450.000 a su cuenta [CUENTA_1].",
  },
  {
    valor: "registro",
    titulo: "Lo que queda registrado",
    pista: "Auditoría sin datos en claro",
    texto: "agente:pagos · preparar_pago\nmandato M-014 · esperando tu aprobación\nhash 9f2c…a71e ← 41bd…07c3",
  },
] as const;

type Valor = (typeof VISTAS)[number]["valor"];

/** "¿Qué ve la IA?": el mismo mensaje en tres vistas. Pestañas accesibles de Astryx. */
export function QueVeLaIa() {
  const [valor, setValor] = useState<Valor>("ia");
  const vista = VISTAS.find((v) => v.valor === valor) ?? VISTAS[1];

  return (
    <Stack gap={4}>
      <TabList value={valor} onChange={(v) => setValor(v as Valor)} role="tablist" hasDivider>
        {VISTAS.map((v) => (
          <Tab key={v.valor} value={v.valor} label={v.titulo} panelId="panel-que-ve-la-ia" />
        ))}
      </TabList>
      <Card padding={6} variant="muted">
        <Stack gap={3} id="panel-que-ve-la-ia" role="tabpanel" aria-label={vista.titulo}>
          <Text type="supporting" className="k-num">{`${vista.pista} · ejemplo con datos sintéticos`}</Text>
          {/* key: al cambiar de pestaña el texto se vuelve a montar y entra con un fundido corto. */}
          <Text key={vista.valor} size="lg" className={`k-num ${estilos.panelIa}`}>
            {vista.texto}
          </Text>
        </Stack>
      </Card>
    </Stack>
  );
}
