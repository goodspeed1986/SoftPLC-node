'use strict';

const IEC_RESERVED = /\b(?:TYPE|END_TYPE|STRUCT|END_STRUCT|PROGRAM|END_PROGRAM|FUNCTION_BLOCK|END_FUNCTION_BLOCK|FUNCTION|END_FUNCTION|VAR|END_VAR|CONFIGURATION|RESOURCE|TASK)\b/i;

function validateIdentifier(value, label = 'Имя типа') {
    const name = String(value || '').trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`${label}: используйте IEC-идентификатор (латинские буквы, цифры и _).`);
    return name;
}

function normalizeFieldDeclarations(input) {
    const text = String(input || '').replace(/\r/g, '');
    const statements = text.split(';').map(x => x.replace(/\/\/.*$/gm, '').trim()).filter(Boolean);
    if (!statements.length) throw new Error('Добавьте хотя бы одно поле структуры.');
    const seen = new Set();
    const normalized = [];
    for (const statement of statements) {
        if (/[{}]/.test(statement) || IEC_RESERVED.test(statement)) throw new Error(`Недопустимое содержимое поля: ${statement}`);
        const match = statement.match(/^([A-Za-z_][A-Za-z0-9_]*(?:\s*,\s*[A-Za-z_][A-Za-z0-9_]*)*)\s*:\s*(.+)$/s);
        if (!match) throw new Error(`Некорректное объявление поля: ${statement}. Ожидается «Name : TYPE;».`);
        const names = match[1].split(',').map(x => x.trim());
        const typeAndInit = match[2].trim();
        if (!typeAndInit || !/^[A-Za-z0-9_\s.,()[\]<>#+'":=-]+$/.test(typeAndInit)) throw new Error(`Недопустимый тип или начальное значение поля: ${statement}`);
        for (const name of names) {
            const key = name.toLowerCase();
            if (seen.has(key)) throw new Error(`Поле ${name} объявлено повторно.`);
            seen.add(key);
        }
        normalized.push(`    ${names.join(', ')} : ${typeAndInit};`);
    }
    return normalized;
}

function buildStructuredTypeSource(name, declarations) {
    const typeName = validateIdentifier(name);
    const fields = normalizeFieldDeclarations(declarations);
    return `TYPE ${typeName} : STRUCT\n${fields.join('\n')}\nEND_STRUCT;\nEND_TYPE\n`;
}

function scanStructuredTypes(content, fileName) {
    const source = String(content || '').replace(/\(\*[\s\S]*?\*\)/g, '').replace(/\/\/.*$/gm, '');
    const result = [];
    const re = /\bTYPE\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*STRUCT\b[\s\S]*?\bEND_STRUCT\s*;?\s*END_TYPE\b/gi;
    let match;
    while ((match = re.exec(source))) result.push({ name: match[1], file: fileName });
    return result;
}

module.exports = { validateIdentifier, normalizeFieldDeclarations, buildStructuredTypeSource, scanStructuredTypes };
