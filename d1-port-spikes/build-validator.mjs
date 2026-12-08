import fs from 'node:fs';
import Ajv from 'ajv';
import standaloneCode from 'ajv/dist/standalone/index.js';
const ajv = new Ajv({ code: { source: true, esm: true } });
const validate = ajv.compile(JSON.parse(fs.readFileSync('schemas/doc.json', 'utf8')));
fs.writeFileSync('src/validateDoc.js', standaloneCode(ajv, validate));
console.log('standalone validator written');
