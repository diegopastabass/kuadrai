# Marco legal y normativo: kuadrai en Chile

> **Aviso:** esto es una investigación de referencia hecha por el equipo para la hackathon, no asesoría legal. Antes de operar con clientes reales hay que validarla con abogados especialistas en datos personales, fintech y materia tributaria.
>
> **Fecha de corte:** 5 de diciembre de 2026.
>
> **Leyenda:**
> - ✅ verificado en el texto oficial de la norma (Diario Oficial / BCN);
> - 🔎 tomado de fuentes secundarias (estudios de abogados, guías especializadas).

---

## Resumen ejecutivo

| Tema | Norma | Estado hoy | Qué significa para kuadrai |
|---|---|---|---|
| Datos personales | Ley 19.628, reformada por la **Ley 21.719** | La reforma **rige desde el 15-10-2027** (postergada por la Ley 21.855). Hasta esa fecha rige la Ley 19.628 original. 🔎 | Hay que diseñar desde ya con el estándar de la Ley 21.719: consentimiento, seguridad, aviso de brechas y contratos con encargados. |
| Finanzas abiertas | **Ley 21.521 (Fintec)**, Título III, y NCG 514 de la CMF, modificada por la NCG 569 | Sistema de Finanzas Abiertas (SFA) proyectado para **julio de 2027**. 🔎 | El camino de largo plazo para leer cartolas es registrarse como Proveedor de Servicios basados en Información (PSBI) y conectarse a APIs reguladas, no pedir la clave del banco. |
| Iniciación de pagos | Ley 21.521, art. 20 | El registro en la CMF es **obligatorio** para iniciar pagos a nombre del cliente. ✅ | kuadrai **no inicia pagos ni toca la plata**. Solo muestra datos de pago y concilia. |
| Secreto bancario | Ley General de Bancos (DFL 3), art. 154 | Vigente. 🔎 | Obliga a los bancos, no a kuadrai. Igual, los datos de cartolas se tratan como confidenciales (Ley 21.719, art. 14 bis). |
| SII | Código Tributario, Res. Ex. SII N° 25/2021 (clave y representantes electrónicos) | Vigente. 🔎 | **No pedir ni guardar la Clave Tributaria.** Preferir el Mandatario Digital, el certificado digital del contribuyente o proveedores autorizados. |
| Delitos informáticos | **Ley 21.459** | Vigente desde 2022. 🔎 | Acceder a sistemas sin autorización, o excediéndola, es delito. Nada de scraping con credenciales fuera de lo que el cliente autorizó. |
| Ciberseguridad | **Ley 21.663** (Ley Marco) | Vigente. La ANCI opera desde 2025. 🔎 | Probablemente no seamos OIV, pero sí aplican buenas prácticas y el reporte de incidentes si se presta un servicio esencial. |

---

## 1. Datos personales: Ley 19.628 y su reforma por la Ley 21.719

### Vigencia
- La Ley 21.719 se publicó el 13-12-2024 y originalmente entraba en vigor el 01-12-2026. ✅ (fecha de publicación)
- La **Ley 21.855** (publicada el 23-11-2026) la **postergó al 15 de octubre de 2027** y amplió de 3 a 5 los miembros del Consejo de la Agencia de Protección de Datos Personales. El fondo de la ley no cambió. 🔎
- Hasta esa fecha sigue rigiendo la Ley 19.628 en su texto original. 🔎
- Durante los primeros 12 meses de vigencia, las empresas de menor tamaño (Ley 20.416) solo pueden recibir amonestación escrita. 🔎

### Qué datos protege
- Los de **personas naturales**. Los datos de una persona jurídica (SpA o Ltda.) no son datos personales en sí mismos.
- En kuadrai, en cambio, **casi todo termina siendo dato personal**:
  - emprendedores que son personas naturales con giro;
  - el RUT y el nombre de quien transfiere en la cartola;
  - los clientes de la pyme;
  - los representantes legales.

### Bases de licitud ✅
- **Art. 12, consentimiento.** Debe ser libre, informado, específico, previo e inequívoco, y es revocable en cualquier momento por un medio equivalente y gratuito. El responsable debe **probar** que lo obtuvo.
- **Art. 13, licitud sin consentimiento:**
  - (a) datos de obligaciones económicas, financieras, bancarias o comerciales, tratados según el Título III;
  - (b) obligación legal;
  - (c) ejecución de un contrato o medidas precontractuales;
  - (d) interés legítimo, si no afecta derechos del titular;
  - (e) defensa de derechos.
- **Aplicación a kuadrai:**
  - Los datos de la propia pyme se tratan con base en el contrato de servicio (13 c).
  - Los datos de los **terceros que aparecen en la cartola** (quien paga) se tratan por interés legítimo (13 d) para conciliar. Eso exige minimizar, informar y no usarlos para nada más.

### Obligaciones clave del responsable
| Obligación | Artículo | Detalle |
|---|---|---|
| Confidencialidad | 14 bis ✅ | Deber de secreto, que subsiste después de terminada la relación. |
| Privacidad por defecto | ✅ (inciso antes del 14 quinquies) | Tratar solo los datos estrictamente necesarios para la actividad. |
| Seguridad | 14 quinquies ✅ | Medidas proporcionales al riesgo: **seudonimización y cifrado**, resiliencia, restauración y evaluación periódica. Ante un incidente, el responsable debe **probar** las medidas que tenía. |
| Reporte de brechas | 14 sexies ✅ | A la Agencia, "sin dilaciones indebidas". Para **datos financieros, bancarios o comerciales** hay que avisar **también a cada titular afectado**, en lenguaje claro. Las vulneraciones deben quedar registradas. |
| Estándares diferenciados para pymes | 14 septies ✅ | La Agencia fijará exigencias según el tamaño (Ley 20.416). |
| Encargados del tratamiento | 15 bis ✅ | Contrato obligatorio con objeto, duración, finalidad, tipo de datos y categorías de titulares. El encargado no puede subcontratar sin autorización escrita y debe reportar brechas al responsable. |
| Evaluación de impacto | 15 ter ✅ | Obligatoria en perfilamiento con efectos significativos y en tratamiento masivo. |
| Decisiones automatizadas | 8 bis ✅ | El titular puede oponerse a decisiones automatizadas que lo afecten significativamente. Aun en las excepciones hay que asegurar sus derechos, incluida la información. |
| Transferencia internacional | 27 ✅ | Es lícita si el país es adecuado, si hay cláusulas contractuales o normas corporativas vinculantes, o si hay un modelo certificado. Sin eso, solo transferencias específicas y no habituales. Existen **cláusulas contractuales modelo** aprobadas. 🔎 |

### Sanciones (art. 35) 🔎
- **Leves:** hasta 5.000 UTM.
- **Graves:** hasta 10.000 UTM.
- **Gravísimas:** hasta 20.000 UTM.
- En reincidencia, las empresas que no son de menor tamaño pueden recibir multas de hasta un 2 % (graves) o un 4 % (gravísimas) de sus ingresos anuales.
- Todas las sanciones quedan anotadas en el Registro Nacional de Sanciones y Cumplimiento.

### ⚠️ El LLM es una transferencia internacional
Cada prompt que el agente envía a una API de LLM alojada fuera de Chile es un **tratamiento por encargado** (art. 15 bis) y una **transferencia internacional** (art. 27). Implicancias:
- **Minimizar y seudonimizar** antes de enviar: reemplazar el RUT y el nombre por tokens (`CLIENTE_017`) y resolverlos de vuelta en el backend.
- Revisar los términos del proveedor (que no entrene con los datos, retención y DPA).
- Declararlo en la política de privacidad.

---

## 2. Acceso a datos bancarios: Ley Fintec 21.521

### Sistema de Finanzas Abiertas (SFA) ✅
- **Art. 17. Qué información se comparte:**
  - historial de transacciones de cuentas corrientes, cuentas vista y de ahorro, tarjetas, créditos, etc.;
  - **antigüedad máxima de 5 años**;
  - solo con autorización del cliente según el art. 23.
- **Art. 19. PSBI:**
  - El **registro es voluntario**, pero solo los inscritos pueden consultar las APIs del SFA.
  - Deben cumplir los requisitos técnicos y de seguridad (arts. 21 y 22).
  - **No pueden inscribirse** quienes hayan cometido infracciones gravísimas y reiteradas a la normativa de datos personales en 24 meses.
- **Art. 20. Iniciación de pagos:**
  - El **registro en la CMF es obligatorio**.
  - No se pueden mantener los dineros del cliente (salvo con las normas del Banco Central) y la información solo puede usarse para el servicio.
- **Art. 23. Consentimiento:**
  - Previo y explícito, por canales digitales seguros.
  - Específico en cuanto al **tipo de información, la finalidad y el plazo máximo de validez**, e identificando al proveedor.
  - **Revocable en cualquier momento.** Revocado, está prohibido seguir consultando.
- **Art. 24. Responsabilidad:**
  - No se puede usar, almacenar ni acceder a datos fuera de lo autorizado.
  - El acceso se interrumpe al revocar o expirar el consentimiento, o ante una vulnerabilidad, avisando al cliente y a la CMF.
- **Art. 22.** Los incidentes de seguridad se reportan a la CMF sin dilaciones.

### Calendario 🔎
- La ley fijaba 18 meses para que la CMF dictara la norma (art. 3° transitorio ✅).
- La NCG 514 (julio de 2024) se modificó con la NCG 569 (junio de 2026). La entrada en vigencia del SFA quedó proyectada para **julio de 2027**, con sandbox desde 9 meses antes. El resto de las instituciones tiene plazo hasta 2030.

### Screen scraping
- El art. 4° transitorio ✅ obliga a quienes **iniciaban pagos** usando las credenciales del cliente a registrarse en la CMF dentro de 12 meses. Si no lo hacen o no los aprueban, deben dejar de operar.
- **No encontramos** en la ley una prohibición general del scraping para *leer* información. 🔎 La doctrina (UDD, 2022) lo describe como una práctica de facto que implica que el cliente entregue su clave a un tercero.
- **Riesgos de pedir la clave del banco:**
  - viola los términos del banco;
  - expone al cliente a fraude;
  - puede configurar acceso ilícito (Ley 21.459) si se excede lo autorizado;
  - choca con el principio de seguridad de la Ley 21.719.

### Opciones para obtener movimientos bancarios (de más a menos recomendable)
1. **Que el usuario suba su cartola** (CSV, Excel o PDF descargado por él mismo). No hay credenciales de por medio. ← **MVP**
2. **Agregadores** que ya operan con los bancos (p. ej. Fintoc). Requiere revisar su modelo de acceso y firmar un contrato de encargo.
3. **SFA (desde 2027):** inscribirse como PSBI y usar las APIs reguladas con el consentimiento del art. 23.
4. ❌ Pedir RUT y clave del banco al usuario y hacer scraping propio.

---

## 3. Secreto y reserva bancaria (LGB, art. 154) 🔎
- El secreto protege depósitos y captaciones; la reserva protege las demás operaciones. Revelar la información está sancionado penalmente.
- Obliga a los **bancos**. El intercambio dentro del SFA con consentimiento no viola el secreto (Ley 21.521, art. 24 ✅).
- Para kuadrai, los datos bancarios recibidos son confidenciales por la Ley 21.719 (art. 14 bis) y por contrato.

---

## 4. Servicio de Impuestos Internos (SII)

### Acceso al portal 🔎
- **Clave Tributaria:** es personal. La Res. Ex. SII N° 25/2021 regula su obtención y la autorización a terceros como **representantes electrónicos**.
- **Mandatario Digital:** el contribuyente autoriza a un tercero, que entra con **su propio RUT y clave**, limitado a los trámites autorizados y revocable. Es el mecanismo oficial para no compartir la clave.
- **Escritorio Contable:** los contadores gestionan varios clientes con una autorización acotada en el tiempo.
- **Certificado digital:** necesario para la facturación electrónica y para consultar el RCV autenticado.

### Registro de Compras y Ventas (RCV) 🔎
- El SII **no expone oficialmente** una API pública del RCV. Los proveedores privados (SimpleAPI, API Gateway, ApiPyme) acceden con las credenciales o el certificado del contribuyente.
- **Recomendación:**
  - MVP: datos simulados.
  - Producción: un proveedor con contrato de encargo, o la importación del RCV que el usuario descarga.

### Reserva tributaria (Código Tributario, art. 35) 🔎
- Obliga a los **funcionarios del SII**. kuadrai queda obligado por la Ley 21.719 y por contrato, no por el art. 35.

### Emisión de DTE 🔎
- Requiere un sistema certificado ante el SII o un proveedor autorizado, y el certificado digital del emisor. En el MVP se simula.

---

## 5. Otras normas relevantes 🔎
- **Ley 21.459 (delitos informáticos):** sanciona el acceso a un sistema informático sin autorización o excediéndola, superando barreras técnicas. También incorpora la responsabilidad penal de las personas jurídicas.
- **Ley 21.663 (Marco de Ciberseguridad):** la ANCI opera desde el 01-01-2025. Hay deberes reforzados para los Operadores de Importancia Vital (OIV) y reporte de incidentes significativos al CSIRT Nacional.
- **Ley 20.416 (Estatuto Pyme):** define las categorías de tamaño de empresa que usan la Ley 21.719 y la CMF.
- **Ley 19.913 (UAF, lavado de activos):** sería relevante si kuadrai custodiara o moviera fondos. **Por diseño no lo hace.**
- **Ley 21.131 (pago a 30 días)** y **Ley 19.983 (factura como título ejecutivo)**: plazos de pago y aceptación de facturas, útiles para cobranza y prefacturas.

---

## 6. Principios de diseño derivados

1. **No tocar la plata.** kuadrai muestra datos de pago y concilia. No inicia pagos ni custodia fondos, así que no necesita registro como iniciador de pagos ni queda sujeto a la UAF.
2. **Nunca credenciales.** No pedir, transmitir ni guardar claves del banco ni la Clave Tributaria del SII.
3. **Minimización y seudonimización hacia el LLM.** Sin RUT, nombres ni números de cuenta en claro en los prompts, salvo cuando sea estrictamente necesario.
4. **Consentimiento granular y revocable**, con registro auditable de cuándo, para qué y por cuánto tiempo.
5. **Humano en el circuito.** El agente propone y el usuario confirma cualquier acción con efectos. Además, el usuario puede oponerse a las decisiones automatizadas (art. 8 bis).
6. **Cifrado y trazabilidad.** Cifrado en tránsito y en reposo, y log de auditoría de accesos.
7. **Plan de brechas.** Saber a quién avisar (la Agencia y, por tratarse de datos financieros, cada titular) y cómo.
8. **Retención limitada**, con eliminación o anonimización al terminar el servicio.

---

## Fuentes

**Textos oficiales**
- Ley 21.719, Diario Oficial 13-12-2024: https://www.diariooficial.interior.gob.cl/publicaciones/2024/12/13/44023/01/2583630.pdf
- Ley 21.719 en BCN: https://www.bcn.cl/leychile/navegar?idNorma=1209272
- Ley 21.521 (Fintec) en BCN: https://www.bcn.cl/leychile/navegar?idNorma=1187323
- Ley 21.663 en BCN: https://www.bcn.cl/leychile/navegar?idNorma=1202434
- Ley 21.459 en BCN: https://www.bcn.cl/leychile/navegar?i=1177743
- CMF, norma del Sistema de Finanzas Abiertas: https://www.cmfchile.cl/portal/principal/613/articles-82743_recurso_1.pdf
- Cláusulas contractuales modelo para transferencias internacionales: https://www.bcn.cl/leychile/navegar?idNorma=1219636
- SII, Mandatario Digital: https://www.sii.cl/destacados/renta/2025/mandatario_digital_empresas.html
- SII, guía de mandato digital: https://www.sii.cl/servicios_online/docs/guia_mandato_digital_y_representar.pdf
- SII, Res. Ex. N° 25/2021: https://www.sii.cl/normativa_legislacion/resoluciones/2021/reso25.pdf
- SII, excepciones a la reserva tributaria: https://www.sii.cl/sitios_de_interes/excepciones_reserva_tributaria.html
- CMF Educa, secreto y reserva bancaria: https://www.cmfchile.cl/educa/600/w3-article-27149.html

**Fuentes secundarias**
- Garrigues, postergación de la Ley 21.719 a octubre de 2027: https://www.garrigues.com/es_ES/noticia/chile-aplaza-octubre-2027-entrada-vigencia-nueva-ley-proteccion-datos-personales-modifica
- AlayIAtrust, Ley 21.855 numeral por numeral: https://alayiatrust.com/blog/ley-21855
- Carey, postergación del SFA: https://www.carey.cl/propuesta-normativa-de-la-cmf-a-la-ncg-n514-posterga-en-12-meses-la-entrada-en-vigencia-del-sistema-de-finanzas-abiertas-y-otorga-mayor-gradualidad-en-su-implementacion/
- Chócale, plazos de finanzas abiertas: https://chocale.cl/2026/06/finanzas-abiertas-en-chile-que-paso-con-los-plazos-y-que-viene-para-los-clientes/
- OFI, NCG 514: https://openfinance.institute/noticias/ncg-514-sistema-de-finanzas-abiertas
- UDD, Finanzas abiertas y web scraping (2022): https://derecho.udd.cl/actualidad-juridica/files/2022/09/AJ-46-21-Finanzas-abiertas-y-web-scrapping-Tom%C3%A1s-Pintor-y-Francisco-Larra%C3%ADn.pdf
- IAPP, Ley 21.663: https://iapp.org/news/a/ley-n-21-663-marco-de-ciberseguridad-en-chile-por-d-nde-partir-
- Fiscalía Nacional, Ley 21.694 y art. 154 LGB: https://www.fiscaliadechile.cl/sites/default/files/documentos/Oficio%20FN%20N%C2%B0%201253-2024%20Requerimientos%20de%20informaci%C3%B3n%20a%20la%20banca.pdf
- API Gateway, RCV vía API (ejemplo de proveedor): https://www.apigateway.cl/products/sii/rcv
