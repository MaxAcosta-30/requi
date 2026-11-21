// Capturas reales para el README. Requiere el entorno de levantar.sh ya arriba (API :5103, Angular :4200)
// y E2E_CLAVE. Uso: E2E_CLAVE=... node capturas.mjs   (escribe en ../../docs/capturas/)
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const clave = process.env.E2E_CLAVE;
if (!clave) throw new Error('Falta E2E_CLAVE');
const base = process.env.WEB_URL ?? 'http://localhost:4200';
const salida = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/capturas');
mkdirSync(salida, { recursive: true });

const tamanos = { '1440': { width: 1440, height: 900 }, '390': { width: 390, height: 844 } };
const temas = ['claro', 'oscuro'];
const browser = await chromium.launch();

async function contexto(tam, tema) {
  return browser.newContext({
    viewport: tamanos[tam], locale: 'es-MX',
    colorScheme: tema === 'oscuro' ? 'dark' : 'light',
    deviceScaleFactor: tam === '390' ? 2 : 1,
  });
}

async function abrirLogin(page) {
  await page.goto(base + '/');
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await page.waitForURL(/\/cuenta\/login/);
}

async function entrar(tam, tema, correo) {
  const ctx = await contexto(tam, tema);
  const page = await ctx.newPage();
  await abrirLogin(page);
  await page.getByLabel('Correo').fill(correo);
  await page.getByLabel('Contraseña').fill(clave);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await page.getByRole('button', { name: 'Salir' }).waitFor({ timeout: 30_000 });
  return { ctx, page };
}

async function llenar(page, lineas) {
  await page.goto(base + '/nueva');
  await page.locator('select[formcontrolname="proveedorId"]').selectOption({ label: 'Papelera E2E' });
  for (let i = 0; i < lineas.length; i++) {
    if (i > 0) await page.getByRole('button', { name: 'Agregar renglón' }).click();
    await page.getByLabel(`Producto ${i + 1}`).selectOption({ label: lineas[i] });
  }
}

async function crear(tam, tema, lineas) {
  const { ctx, page } = await entrar(tam, tema, 'solicitante@demo.requi');
  await llenar(page, lineas);
  await page.getByRole('button', { name: 'Enviar a firma' }).click();
  const aviso = await page.getByRole('status').filter({ hasText: 'enviada' }).innerText();
  const folio = /REQ-\d{6}/.exec(aviso)[0];
  await ctx.close();
  return folio;
}

async function aprobar(correo, folio) {
  const { ctx, page } = await entrar('1440', 'claro', correo);
  await page.getByRole('link', { name: 'Por aprobar' }).click();
  await page.getByRole('listitem').filter({ hasText: folio }).getByRole('link', { name: 'Papelera E2E' }).click();
  await page.getByRole('button', { name: 'Aprobar y firmar' }).click();
  await page.getByText('Ya registraste tu decisión.').waitFor();
  await ctx.close();
}

// Datos: A queda con 1 de 2 firmas; B se aprueba completa y el Outbox crea la orden y el aviso.
const folioA = await crear('1440', 'claro', ['Impresora láser E2E', 'Escritorio ejecutivo E2E']);
const folioB = await crear('1440', 'claro', ['Impresora láser E2E', 'Escritorio ejecutivo E2E']);
await aprobar('aprobador@demo.requi', folioA);
await aprobar('aprobador@demo.requi', folioB);
await aprobar('aprobador2@demo.requi', folioB);

async function foto(page, nombre, tam, tema, completa = false) {
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: `${salida}/${nombre}-${tema}-${tam}.png`, fullPage: completa });
  console.log('ok', `${nombre}-${tema}-${tam}.png`);
}

for (const tam of Object.keys(tamanos)) {
  for (const tema of temas) {
    // 1. Login (página servida por la API)
    const anon = await contexto(tam, tema);
    const pl = await anon.newPage();
    await abrirLogin(pl);
    await foto(pl, '1-login', tam, tema);
    await anon.close();

    // 2-4. Solicitante
    const s = await entrar(tam, tema, 'solicitante@demo.requi');
    await s.page.goto(base + '/');
    await s.page.getByText(folioA).first().waitFor();
    await foto(s.page, '2-mis-requisiciones', tam, tema);
    await llenar(s.page, ['Impresora láser E2E', 'Escritorio ejecutivo E2E']);
    await foto(s.page, '3-nueva-requisicion', tam, tema, true);
    await s.page.goto(base + '/');
    await s.page.getByRole('listitem').filter({ hasText: folioA }).getByRole('link', { name: 'Papelera E2E' }).click();
    await s.page.waitForURL(/\/requisiciones\//);
    await s.page.getByRole('img', { name: '1 de 2 firmas' }).waitFor();
    await foto(s.page, '4-detalle-firmas', tam, tema, true);
    await s.ctx.close();

    // 5-6. Compras: orden y bandeja del proveedor
    const c = await entrar(tam, tema, 'compras@demo.requi');
    await c.page.goto(base + '/compras/ordenes');
    await c.page.getByText(/OC-\d{6}/).first().waitFor({ timeout: 40_000 });
    await foto(c.page, '5-ordenes-de-compra', tam, tema);
    await c.page.goto(base + '/compras/avisos');
    await c.page.getByText(/Orden de compra OC-\d{6}/).first().waitFor({ timeout: 40_000 });
    await foto(c.page, '6-bandeja-proveedor', tam, tema);
    await c.ctx.close();
  }
}
await browser.close();
