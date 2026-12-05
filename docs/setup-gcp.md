# Setup de Google Cloud / Firebase (pendiente — para un integrante del equipo)

> Criterio de salida de F0: hello world desplegado con un rollout manual aprobado por el líder. Costos: ver ADR-0007.

## 1. Cuenta y facturación (lo hace la persona dueña de la cuenta)
1. Entrar a https://console.cloud.google.com/freetrial y activar la **prueba gratuita** (créditos por 90 días).
   - Google pide una tarjeta **solo para verificar identidad**; no cobra salvo que se active a mano la cuenta de pago por uso.
   - "Tipo de cuenta": Individual si aparece; si no, Empresa con nombre y dirección personales.
2. Crear un **presupuesto** de US$10 con alertas al 50/90/100 % (Facturación → Presupuestos y alertas).

## 2. Proyecto Firebase
1. https://console.firebase.google.com → Agregar proyecto → elegir el proyecto de GCP de la prueba (p. ej. `kuadrai-hackathon`). Desactivar Google Analytics.
2. Plan **Blaze** vinculado a la cuenta de facturación de la **prueba gratuita**.
3. Firestore en modo producción, ubicación `nam5` o `us-central1` (ADR-0007). Authentication: habilitar Google y Correo/contraseña.
4. Pasarle el **project ID** al líder de integración (va a `.firebaserc`).

## 3. App Hosting
1. Firebase → App Hosting → Crear backend → conectar GitHub `diegopastabass/kuadrai`, rama `main`, directorio raíz **`apps/web`**, región `us-central1`.
2. **Desactivar los rollouts automáticos** (AGENTS.md: cada deploy es manual y aprobado).
3. No crear el primer rollout: lo hace el líder con el tag `demo-v0`.

## 4. CLI en local (opcional)
```powershell
.\node_modules\.bin\firebase.cmd login
.\node_modules\.bin\firebase.cmd use --add
```
