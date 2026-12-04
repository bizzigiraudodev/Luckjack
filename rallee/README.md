# Rallee

Juego de rally 3D para navegador: estética cartoon cel-shaded con contornos de tinta y físicas simcade.

## Jugar en local

```bash
npm install
npm run dev      # abre http://localhost:5173 (también accesible desde el celu en la misma red)
npm run build    # genera dist/ para publicar
```

## Controles

| Acción | Teclado | Táctil | Joystick |
|---|---|---|---|
| Acelerar | W / ↑ | GAS | RT |
| Frenar / marcha atrás | S / ↓ | FRENO | LT |
| Doblar | A D / ← → | ◀ ▶ | stick izq. |
| Freno de mano | Espacio | FRENO DE MANO | A / B |
| Volver al camino | R | ↺ | Y |
| Cámara | C | 🎥 | X |

## Cómo está armado

- `src/car.js` — física del auto: cuerpo rígido, suspensión por rayo en cada rueda, barras estabilizadoras,
  modelo de neumático con agarre combinado (longitudinal + lateral) y curva que cae al deslizar,
  tracción integral 42/58 con diferenciales autoblocantes, ABS, caja automática y una ayuda de
  estabilidad (`assist`) que deja derrapar pero evita el trompo.
- `src/world.js` — terreno procedural, tramo cerrado (spline) con sectores de asfalto y ripio,
  pinos, piedras, estacas, público, arco de largada y cielo.
- `src/toon.js` — materiales cel-shaded y contornos por casco invertido.
- `src/main.js` — loop, cámara, vueltas/checkpoints, HUD y minimapa.
- `src/effects.js`, `src/audio.js`, `src/input.js` — polvo, motor sintetizado y controles.

Los parámetros del auto están en `CAR_DEFAULTS` (`src/car.js`); cada superficie en `SURFACES` (`src/world.js`).
