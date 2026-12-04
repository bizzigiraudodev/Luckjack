# Rallee

Juego de rally 3D para navegador: tramos contra reloj con copiloto (pacenotes), HUD de simulador y físicas simcade,
sobre un mundo y un auto con estética cartoon cel-shaded y contornos de tinta.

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
| Cámara | C | CAM | X |
| Subir / bajar cambio (manual) | E / Shift · Q / Ctrl | + / − | RB / LB |
| Repetir nota del copiloto | N | — | — |

## Cómo está armado

- `src/car.js` — física del auto: cuerpo rígido, suspensión por rayo en cada rueda, barras estabilizadoras,
  modelo de neumático con agarre combinado (longitudinal + lateral) y curva que cae al deslizar,
  tracción integral 42/58 con diferenciales autoblocantes, ABS, caja automática y una ayuda de
  estabilidad (`assist`) que deja derrapar pero evita el trompo.
- `src/world.js` — terreno procedural, tramo técnico generado y validado (sin cruces, radios jugables) con sectores de asfalto y ripio,
  pinos, piedras, estacas, público, arco de largada y cielo.
- `src/toon.js` — materiales cel-shaded y contornos por casco invertido.
- `src/pacenotes.js` — analiza curvatura y relieve del tramo y genera las notas (dirección, gravedad 1–6 / H,
  larga, cierra, abre, no cortar, crestas, saltos, cambios de superficie y distancias), los íconos y la voz del
  copiloto (Web Speech, español).
- `src/main.js` — loop, cámara, tramo de punta a punta con parciales y récord, copiloto, HUD (tacómetro, notas,
  progreso) y opciones (caja auto/manual, copiloto con voz o solo visual, ayudas simcade/simulación).
- `src/effects.js`, `src/audio.js`, `src/input.js` — polvo, motor sintetizado y controles.

Los parámetros del auto están en `CAR_DEFAULTS` (`src/car.js`); cada superficie en `SURFACES` (`src/world.js`).

`npm run single` genera `dist/rallee-single.html`, un único archivo autocontenido para compartir.

## Créditos

Modelos de autos: [Scitizia Rally Fleet 64](https://github.com/kayquer/scitizia-frota-64) (CC0 1.0). En el juego se les aplica sombreado toon, contornos y libreas propias. Ver `assets/cars/CREDITS.md`.
