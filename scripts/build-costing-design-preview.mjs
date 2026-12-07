// Build the existing React design screen into an offline, self-contained file.
// Uses dependencies already installed in this repository. No server, uploads,
// external fonts, external scripts, or real API requests are needed.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const { transform } = require(path.join(root, 'node_modules/next/dist/build/swc/index.js'));
const css = await readFile(path.join(root, 'src/features/costing/preview/CostInventoryPreview.module.css'), 'utf8');
const classes = [...new Set([...css.matchAll(/\.([A-Za-z_][\w-]*)/g)].map(match => match[1]))];
const classMap = Object.fromEntries(classes.map(name => [name, 'tfci_' + name]));
const scopedCss = css.replace(/\.([A-Za-z_][\w-]*)/g, (match, name) => '.' + classMap[name]);
const sourceFiles = [
  'shared/costing/stockDomain.js',
  'src/features/costing/preview/demoData.js',
  'src/features/costing/preview/CostInventoryPreview.jsx',
];
const modules = await Promise.all(sourceFiles.map(async name => (await readFile(path.join(root, name), 'utf8'))
  .replace(/^import[^;\n]+;[ \t]*$/gm, '')
  .replace(/^export default /gm, '')
  .replace(/^export /gm, '')));
const source = 'const {useEffect,useMemo,useRef,useState}=React;\nconst s=' + JSON.stringify(classMap) + ';\n' + modules.join('\n\n') + '\nReactDOM.createRoot(document.getElementById("root")).render(React.createElement(CostInventoryPreview));';
const compiled = await transform(source, {
  filename: 'timefit-cost-inventory-design.jsx',
  jsc: { target: 'es2020', parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'classic', development: false } } },
  module: { type: 'commonjs' },
  sourceMaps: false,
  minify: false,
});
if (/\brequire\s*\(/.test(compiled.code)) throw new Error('Offline preview must not require runtime imports.');
const React = require(path.join(root, 'node_modules/react'));
const ReactDOMServer = require(path.join(root, 'node_modules/react-dom/server'));
let initialMarkup = '';
const context = vm.createContext({
  React, ReactDOMServer, console, Intl, Date,
  document: { getElementById: () => null },
  ReactDOM: { createRoot: () => ({ render: element => { initialMarkup = ReactDOMServer.renderToStaticMarkup(element); } }) },
});
vm.runInContext(compiled.code, context, { timeout: 10000 });
assert.ok(initialMarkup.includes('원가·재고') && initialMarkup.includes('325,700'));
const screenChecks = [
  ['StockView', '{model:createDemoState(),canViewCost:true,stockFilter:"all"}', '재료별 현재고'],
  ['ReceiptsView', '{model:createDemoState(),canViewCost:true}', '매입 수집함'],
  ['MenusView', '{model:createDemoState(),canViewCost:true}', '새우 토마토 파스타'],
  ['ProductionView', '{model:createDemoState(),canViewCost:true}', '생산 완료 반영'],
  ['CountsView', '{model:createDemoState()}', '재고 실사표'],
  ['ReviewView', '{model:createDemoState()}', '생크림'],
];
for (const [component, props, expected] of screenChecks) {
  const markup = vm.runInContext('ReactDOMServer.renderToStaticMarkup(React.createElement(' + component + ',' + props + '))', context);
  assert.ok(markup.includes(expected), 'Missing expected screen content: ' + component);
}
const quantityOnlyMarkup = vm.runInContext('ReactDOMServer.renderToStaticMarkup(React.createElement(StockView,{model:createDemoState(),canViewCost:false,stockFilter:"all"}))', context);
assert.ok(!quantityOnlyMarkup.includes('325,700') && !quantityOnlyMarkup.includes('재고 환산액'));
const react = await readFile(path.join(root, 'node_modules/react/umd/react.production.min.js'), 'utf8');
const reactDom = await readFile(path.join(root, 'node_modules/react-dom/umd/react-dom.production.min.js'), 'utf8');
const script = code => '<script>' + code.replace(/<\/script/gi, '<\\/script') + '</script>';
const html = '<!doctype html>\n<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; connect-src \'none\'; font-src \'none\'; base-uri \'none\'; form-action \'none\'"><title>TimeFit · 원가·재고 디자인 시안</title><style>html,body{margin:0;padding:0;width:100%;background:#f6f8fc}body{font-family:-apple-system,BlinkMacSystemFont,sans-serif}button,input,select{font:inherit}' + scopedCss + '</style></head><body><div id="root"></div>' + script(react) + script(reactDom) + script(compiled.code) + '</body></html>\n';
const destination = path.join(root, 'docs/design/timefit-cost-inventory-preview.html');
await mkdir(path.dirname(destination), { recursive: true });
await writeFile(destination, html);
console.log(JSON.stringify({ output: destination, bytes: Buffer.byteLength(html), serverRenderedScreens: screenChecks.length, quantityOnlyViewChecked: true, externalAssets: 0, realApiConnections: 0 }));
