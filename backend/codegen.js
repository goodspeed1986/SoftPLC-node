const fs = require('fs');

const TYPE_MAP = {
    BOOL: { cType: 'uint8_t', size: 1, align: 1, read: 'getUint8', write: 'setUint8', isBool: true },
    BYTE: { cType: 'uint8_t', size: 1, align: 1, read: 'getUint8', write: 'setUint8' },
    SINT: { cType: 'int8_t', size: 1, align: 1, read: 'getInt8', write: 'setInt8' },
    USINT: { cType: 'uint8_t', size: 1, align: 1, read: 'getUint8', write: 'setUint8' },
    INT: { cType: 'int16_t', size: 2, align: 2, read: 'getInt16', write: 'setInt16' },
    UINT: { cType: 'uint16_t', size: 2, align: 2, read: 'getUint16', write: 'setUint16' },
    WORD: { cType: 'uint16_t', size: 2, align: 2, read: 'getUint16', write: 'setUint16' },
    DINT: { cType: 'int32_t', size: 4, align: 4, read: 'getInt32', write: 'setInt32' },
    UDINT: { cType: 'uint32_t', size: 4, align: 4, read: 'getUint32', write: 'setUint32' },
    DWORD: { cType: 'uint32_t', size: 4, align: 4, read: 'getUint32', write: 'setUint32' },
    REAL: { cType: 'float', size: 4, align: 4, read: 'getFloat32', write: 'setFloat32' },
    LINT: { cType: 'int64_t', size: 8, align: 8, read: 'getBigInt64', write: 'setBigInt64' },
    ULINT: { cType: 'uint64_t', size: 8, align: 8, read: 'getBigUint64', write: 'setBigUint64' },
    LREAL: { cType: 'double', size: 8, align: 8, read: 'getFloat64', write: 'setFloat64' },
    // IEC_TIME is IEC_TIMESPEC { long tv_sec; long tv_nsec; }.
    // It is exported as two fixed-width int64 fields to keep the JS/C bridge ABI portable.
    TIME: { cType: 'IEC_TIME', size: 16, align: 8, bridgeType: 'time', isTime: true },
};


function splitInstanceAndField(iecPath) {
    const parts = iecPath.split('.');
    if (parts.length === 2) {
        return {
            instVar: '',
            fieldPath: `${parts[0]}__${parts[1]}`
        };
    }
    if (parts.length >= 4) {
        const res = parts[1];
        const inst = parts[2];
        const fieldPath = parts.slice(3).join('.');
        return {
            instVar: `${res}__${inst}`,
            fieldPath
        };
    }
    return {
        instVar: '',
        fieldPath: iecPath.replace(/\./g, '__')
    };
}

function toCVariableExpr(iecPath) {
    const { instVar, fieldPath } = splitInstanceAndField(iecPath);
    return instVar ? `${instVar}.${fieldPath}` : fieldPath;
}

/**
 * Access to a declared IEC variable owned by a POU instance.
 * MatIEC wraps variables in __DECLARE_VAR, so composite members are
 * addressed through __GET_VAR(root, .member.path).
 *
 * cRoot is the C instance expression (resource__instance).
 * cVar is the IEC root variable name (MYTEST).
 * cMember is the path after the root, including .table[index] for arrays.
 */
function buildCompositeGet(variable) {
    return `__GET_VAR(${variable.cRoot}.${variable.cVar},${variable.cMember})`;
}

function buildCompositeSet(variable, valueExpr) {
    return `__SET_VAR(${variable.cRoot}.,${variable.cVar},${variable.cMember},${valueExpr});`;
}

function buildGetVarExpression(variable) {
    if (variable.accessKind === 'composite') return buildCompositeGet(variable);
    return `__GET_VAR(${variable.cExpr},)`;
}

function buildSetVarStatement(variable, valueExpr) {
    if (variable.accessKind === 'composite') return buildCompositeSet(variable, valueExpr);

    const { instVar, fieldPath } =
        splitInstanceAndField(variable.fullPath || variable.cExpr);
    const prefix = instVar ? `${instVar}.` : '';
    return `__SET_VAR(${prefix},${fieldPath},,${valueExpr});`;
}

function coerceValue(field, rawValue) {
    if (field.isBool) {
        if (typeof rawValue === 'boolean') return rawValue ? 1 : 0;
        if (typeof rawValue === 'string') {
            const s = rawValue.trim().toLowerCase();
            return (s === '1' || s === 'true' || s === 'on') ? 1 : 0;
        }
        return rawValue ? 1 : 0;
    }
    if (field.read === 'getFloat32' || field.read === 'getFloat64') {
        const num = Number(rawValue);
        return Number.isFinite(num) ? num : 0;
    }
    if (field.read === 'getBigInt64' || field.read === 'getBigUint64') {
        return BigInt(rawValue || 0);
    }
    const num = Number(rawValue);
    return Number.isFinite(num) ? Math.trunc(num) : 0;
}

function parseVariablesCsv(csvPath, retainVarNames = new Set(), variableDeclarations = [], structuredTypes = {}) {
    const content = fs.readFileSync(csvPath, 'utf-8');
    const lines = content.split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('//'));

    const inputs = [];
    const outputs = [];
    const globalVariables = [];
    const externStructs = new Map();
    let fieldCounter = 0;

    const retainUpper = new Set(
        Array.from(retainVarNames || []).map(n => String(n).trim().toUpperCase())
    );

    const declarations = Array.isArray(variableDeclarations) ? variableDeclarations : [];
    const globalDeclarations = declarations.filter(d => d.declarationKind === 'VAR_GLOBAL');
    const globalNames = new Set(globalDeclarations.map(d => String(d.name || '').toUpperCase()));
    const declarationsByName = new Map();
    for (const declaration of declarations) {
        const key = String(declaration.name || '').toUpperCase();
        if (!key) continue;
        if (!declarationsByName.has(key)) declarationsByName.set(key, []);
        declarationsByName.get(key).push(declaration);
    }
    const pouTypeByInstance = new Map();
    const pouInstancesByType = new Map();

    const registerPouInstancePath = (instancePath, pouType) => {
        const normalizedPath = String(instancePath || '').trim().toUpperCase();
        const normalizedType = String(pouType || '').trim().toUpperCase();
        if (!normalizedPath || !normalizedType) return;
        const parts = normalizedPath.split('.');
        if (parts.length !== 3) return;
        pouTypeByInstance.set(`${parts[1]}__${parts[2]}`, normalizedType);
        if (!pouInstancesByType.has(normalizedType)) pouInstancesByType.set(normalizedType, new Set());
        pouInstancesByType.get(normalizedType).add(normalizedPath);
    };

    // Предварительный проход: VARIABLES.csv обычно выводит FB раньше VAR,
    // но связывание не должно зависеть от порядка строк в CSV.
    for (const rawLine of lines) {
        const cols = rawLine.split(';').map(c => c.trim());
        if (cols.length < 5 || (cols[1] || '').toUpperCase() !== 'FB') continue;
        const instPath = (cols[2] || cols[3] || '').toUpperCase();
        const pouType = ((cols[5] || cols[4]) || '').trim().toUpperCase();
        const parts = instPath.split('.');
        if (parts.length === 3 && pouType) {
            externStructs.set(`${parts[1]}__${parts[2]}`, pouType);
            registerPouInstancePath(instPath, pouType);
        }
    }

    for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (/^\d+$/.test(trimmed)) {
            continue;
        }

        const cols = rawLine.split(';').map(c => c.trim());
        if (cols.length < 3) continue;

        if (cols.length === 3 || (cols.length >= 4 && !cols[3] && !cols[4])) {
            const instPath = cols[1].toUpperCase();
            const pouType = cols[2].toUpperCase();
            const parts = instPath.split('.');
            if (parts.length === 3 && pouType) {
                externStructs.set(`${parts[1]}__${parts[2]}`, pouType);
                registerPouInstancePath(instPath, pouType);
            }
            continue;
        }

        const kind = (cols[1] || '').toUpperCase();
        const fullPath = (cols[2] || cols[3] || '').trim().toUpperCase();
        const iecType = ((cols[5] || cols[4]) || '').trim().toUpperCase();

        if (!fullPath) continue;
        const parts = fullPath.split('.');

        if (kind === 'FB' && parts.length === 3 && iecType) {
            externStructs.set(`${parts[1]}__${parts[2]}`, iecType);
            registerPouInstancePath(fullPath, iecType);
            continue;
        }

        if (kind !== 'VAR') continue;

        const typeInfo = TYPE_MAP[iecType];
        if (!typeInfo) continue;

        const ownerType = parts.length >= 4
            ? pouTypeByInstance.get(`${parts[1]}__${parts[2]}`)
            : null;
        const relParts = parts.slice(3);
        if (relParts.length === 0) continue;

        // MatIEC can emit malformed flat VAR rows for ARRAY OF STRUCT values:
        // e.g. MAIN.ENABLED / MAIN.VALUE instead of MYTEST[1].ENABLED.
        // When the POU declarations are available, accept direct POU members
        // only if they really exist in that POU. Nested FB members remain valid
        // and are handled below (relParts.length > 1).
        if (ownerType && relParts.length === 1) {
            const ownerDeclarations = declarations.filter(d =>
                String(d.scopeKind || '').toLowerCase() === 'pou' &&
                String(d.pouName || '').trim().toUpperCase() === ownerType
            );
            if (ownerDeclarations.length > 0) {
                const declaredDirectMember = ownerDeclarations.some(d =>
                    String(d.name || '').trim().toUpperCase() === relParts[0]
                );
                if (!declaredDirectMember) continue;
            }
        }

        const leafName = relParts[relParts.length - 1];
        // Export FB internals as scalar telemetry fields as well. The online
        // variable tree groups them under their owning instance; hiding these
        // fields here made TON/TOF/TP and nested user FBs appear empty.
        const shortName = relParts.join('_');
        const cExpr = toCVariableExpr(fullPath);
        const isRetain =
            retainUpper.has(leafName) ||
            retainUpper.has(shortName) ||
            retainUpper.has(fullPath);

        const namedDeclarations = declarationsByName.get(leafName) || [];
        let declaration = null;
        if (ownerType) {
            declaration = namedDeclarations.find(d =>
                String(d.scopeKind || '').toLowerCase() === 'pou' &&
                String(d.pouName || '').trim().toUpperCase() === ownerType &&
                String(d.name || '').trim().toUpperCase() === leafName
            ) || null;
        } else {
            const directDeclarations = namedDeclarations.filter(d =>
                String(d.scopeKind || '').toLowerCase() === 'pou' &&
                String(d.name || '').trim().toUpperCase() === leafName
            );
            if (directDeclarations.length === 1) declaration = directDeclarations[0];
        }

        // Семантика IEC-декларации приоритетнее соглашения IN_/OUT_.
        // Префиксы оставлены только как fallback для старых проектов/неразобранных POU.
        let varClass = 'VAR';
        let direction = 'internal';
        // VAR_EXTERNAL — это ссылка на GVL, а не отдельное поле экземпляра POU.
        // Само глобальное значение добавляется один раз из VAR_GLOBAL ниже.
        if (declaration && (declaration.declarationKind === 'VAR_EXTERNAL' ||
            declaration.declarationKind === 'VAR_GLOBAL')) {
            continue;
        }
        if (!ownerType && globalNames.has(leafName) && parts.length < 4) continue;
        if (declaration) {
            direction = declaration.direction || 'internal';
            if (direction === 'input') varClass = 'IN';
            else if (direction === 'output') varClass = 'OUT';
            else if (direction === 'inout') varClass = 'IN_OUT';
            else if (direction === 'global') varClass = 'GLOBAL';
        } else if (/^IN_/i.test(leafName)) {
            varClass = 'IN'; direction = 'input';
        } else if (/^OUT_/i.test(leafName)) {
            varClass = 'OUT'; direction = 'output';
        }

        const idx = fieldCounter++;
        const item = {
            name: shortName,
            rawName: leafName,
            fullPath,
            cField: `var_in_${idx}`,
            cExpr,
            accessKind: 'pou',
            iecType,
            varClass,
            direction,
            declarationKind: declaration ? declaration.declarationKind : null,
            scopeKind: declaration ? declaration.scopeKind : (parts.length >= 4 ? 'pou' : 'unknown'),
            ownerType: ownerType || (declaration ? declaration.pouName : null),
            isPhysicalIoCandidate: !!(declaration && declaration.pouKind === 'PROGRAM' &&
                ['VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT'].includes(declaration.declarationKind)),
            location: declaration ? declaration.location : null,
            isRetain: isRetain || !!(declaration && declaration.isRetain),
            ...typeInfo
        };

        // TIME is currently a read-only diagnostic value. Do not generate an
        // input/RETAIN write path for IEC_TIMESPEC until explicit write support exists.
        if (!item.isTime && (item.isRetain || varClass === 'IN' || varClass === 'IN_OUT')) {
            inputs.push(item);
        }

        outputs.push({
            ...item,
            cField: `var_out_${idx}`
        });
    }


    // MatIEC VARIABLES.csv omits user-defined STRUCT members on some versions.
    // Reconstruct telemetry leaves from IEC declarations and STRUCT definitions,
    // but address them through the generated MatIEC instance C object.
    const existingPaths = new Set(outputs.map(x => String(x.fullPath || '').toUpperCase()));
    // Include both PROGRAM instances (three-column records) and FB instances.
    // MatIEC CSV ordering and record kind differ between compiler versions.
    const instancesByPou = new Map();
    for (const [typeName, paths] of pouInstancesByType.entries()) {
        instancesByPou.set(typeName, Array.from(paths));
    }

    const typeDefs = structuredTypes && typeof structuredTypes === 'object' ? structuredTypes : {};
    const maxLeaves = 4096;
    let generatedLeaves = 0;

    // IEC composite declarations are expanded recursively into scalar leaves.
    // Supported forms:
    //   T
    //   ARRAY[lo..hi] OF T
    //   nested STRUCT fields
    //   arrays of scalar/STRUCT, including arrays nested in STRUCTs
    //   multiple array dimensions (represented as chained MatIEC .table[]).
    const parseArrayType = (typeText) => {
        let rest = String(typeText || '').trim();
        const dimensions = [];
        while (/^ARRAY\s*\[/i.test(rest)) {
            const m = rest.match(/^ARRAY\s*\[\s*([^\]]+)\s*\]\s+OF\s+(.+)$/i);
            if (!m) return null;
            const bounds = m[1].split(',').map(x => x.trim());
            for (const bound of bounds) {
                const range = bound.match(/^(-?\d+)\s*\.\.\s*(-?\d+)$/);
                if (!range) return null;
                const lo = Number(range[1]);
                const hi = Number(range[2]);
                if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi) || hi < lo) return null;
                if (hi - lo + 1 > 256) return null;
                dimensions.push({ lo, hi });
            }
            rest = m[2].trim();
        }
        return dimensions.length ? { dimensions, elementType: rest.toUpperCase() } : {
            dimensions: [], elementType: rest.toUpperCase()
        };
    };

    const expandDeclaredType = (typeText, fullPath, cRoot, cVar, cMember, stack, depth) => {
        if (depth > 16 || generatedLeaves >= maxLeaves) return [];
        const parsed = parseArrayType(typeText);
        if (!parsed) return [];
        const { dimensions, elementType } = parsed;
        const out = [];

        const expandAt = (dimIndex, fullBase, memberBase, nextDepth) => {
            if (generatedLeaves >= maxLeaves) return;
            if (dimIndex < dimensions.length) {
                const { lo, hi } = dimensions[dimIndex];
                for (let n = lo; n <= hi && generatedLeaves < maxLeaves; n++) {
                    const cIndex = `.table[(${n}) - (${lo})]`;
                    expandAt(
                        dimIndex + 1,
                        `${fullBase}[${n}]`,
                        `${memberBase}${cIndex}`,
                        nextDepth + 1
                    );
                }
                return;
            }

            const scalar = TYPE_MAP[elementType];
            if (scalar) {
                out.push({
                    fullPath: fullBase,
                    cRoot,
                    cVar,
                    cMember: memberBase || '',
                    iecType: elementType
                });
                generatedLeaves++;
                return;
            }

            const fields = typeDefs[elementType];
            if (!Array.isArray(fields)) return;
            if (stack.has(elementType)) return;
            const nextStack = new Set(stack);
            nextStack.add(elementType);

            for (const field of fields) {
                if (generatedLeaves >= maxLeaves) break;
                const fieldName = String(field.name || '').trim().toUpperCase();
                const fieldType = String(field.type || '').trim().toUpperCase();
                if (!fieldName || !fieldType) continue;
                expandDeclaredType(
                    fieldType,
                    `${fullBase}.${fieldName}`,
                    cRoot,
                    cVar,
                    `${memberBase}.${fieldName}`,
                    nextStack,
                    nextDepth + 1
                ).forEach(x => out.push(x));
            }
        };

        expandAt(0, fullPath, cMember, depth);
        return out;
    };

    for (const declaration of declarations) {
        if (!declaration || !declaration.pouName || declaration.scopeKind !== 'pou') continue;
        const declaredType = String(declaration.iecType || '').trim().toUpperCase();
        if (!declaredType) continue;

        const parsedRoot = parseArrayType(declaredType);
        if (!parsedRoot) continue;
        const rootType = parsedRoot.elementType;
        // Scalar declarations are already collected from VARIABLES.csv.
        if (TYPE_MAP[rootType] && parsedRoot.dimensions.length === 0) continue;
        if (!TYPE_MAP[rootType] && !Array.isArray(typeDefs[rootType])) continue;

        const instances = instancesByPou.get(String(declaration.pouName).toUpperCase()) || [];
        for (const instancePath of instances) {
            const rootName = String(declaration.name || '').trim().toUpperCase();
            if (!rootName) continue;
            const parts = instancePath.split('.');
            if (parts.length !== 3) continue;
            const cRoot = `${parts[1]}__${parts[2]}`;
            const basePath = `${instancePath}.${rootName}`;

            const leaves = expandDeclaredType(
                declaredType,
                basePath,
                cRoot,
                rootName,
                '',
                new Set(),
                0
            );

            for (const leaf of leaves) {
                const normalizedPath = leaf.fullPath.toUpperCase();
                const typeInfo = TYPE_MAP[leaf.iecType];
                if (!typeInfo) continue;

                const relParts = leaf.fullPath.split('.').slice(3);
                const leafName = relParts[relParts.length - 1] || rootName;
                const idx = fieldCounter++;
                const varClass = declaration.direction === 'input' ? 'IN' :
                    (declaration.direction === 'output' ? 'OUT' :
                    (declaration.direction === 'inout' ? 'IN_OUT' : 'VAR'));
                const item = {
                    name: relParts.join('_'),
                    rawName: leafName,
                    fullPath: normalizedPath,
                    cField: `var_out_${idx}`,
                    cExpr: null,
                    cRoot: leaf.cRoot,
                    cVar: leaf.cVar,
                    cMember: leaf.cMember,
                    accessKind: 'composite',
                    iecType: leaf.iecType,
                    varClass,
                    direction: declaration.direction || 'internal',
                    declarationKind: declaration.declarationKind,
                    scopeKind: 'pou',
                    ownerType: declaration.pouName,
                    isPhysicalIoCandidate: !!(declaration.pouKind === 'PROGRAM' &&
                        ['VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT'].includes(declaration.declarationKind)),
                    location: declaration.location || null,
                    isRetain: !!declaration.isRetain,
                    ...typeInfo
                };
                // If MatIEC already exported this array/STRUCT leaf as a flat VAR
                // row, replace that entry: its plain cExpr would address `.table`
                // incorrectly and can produce `field not found` in TinyCC.
                const outputIndex = outputs.findIndex(x =>
                    String(x.fullPath || '').toUpperCase() === normalizedPath
                );
                if (outputIndex >= 0) outputs.splice(outputIndex, 1);
                for (let inputIndex = inputs.length - 1; inputIndex >= 0; inputIndex--) {
                    if (String(inputs[inputIndex].fullPath || '').toUpperCase() === normalizedPath) {
                        inputs.splice(inputIndex, 1);
                    }
                }
                outputs.push(item);
                if (!item.isTime && (item.isRetain || item.varClass === 'IN' || item.varClass === 'IN_OUT')) {
                    inputs.push({ ...item, cField: `var_in_${idx}` });
                }
                existingPaths.add(normalizedPath);
            }
        }
    }

    // Глобальные переменные CONFIGURATION объявляются в MatIEC как отдельные
    // глобальные IEC-объекты. Для доступа используем accessor API MatIEC,
    // а не структуру PROGRAM/FB.
    for (const declaration of globalDeclarations) {
        const globalName = String(declaration.name || '').toUpperCase();
        const iecType = String(declaration.iecType || '').toUpperCase();
        const typeInfo = TYPE_MAP[iecType];
        if (!globalName || !typeInfo) continue; // пока bridge поддерживает только scalar TYPE_MAP

        const idx = fieldCounter++;
        const location = declaration.location || null;
        const direction = location && /^%I/i.test(location)
            ? 'input'
            : (location && /^%Q/i.test(location) ? 'output' : 'global');
        const fullPath = `${declaration.configurationName || 'CONFIGURATION'}.${globalName}`;
        const item = {
            name: globalName,
            rawName: globalName,
            fullPath,
            cField: `var_out_${idx}`,
            cExpr: `__GET_GLOBAL_${globalName}()`,
            accessKind: 'global',
            globalName,
            iecType,
            varClass: 'GLOBAL',
            direction,
            declarationKind: 'VAR_GLOBAL',
            scopeKind: 'global',
            ownerType: declaration.configurationName || null,
            isPhysicalIoCandidate: true,
            location,
            isRetain: !!declaration.isRetain || retainUpper.has(globalName),
            ...typeInfo
        };
        globalVariables.push(item);
        // %I globals are real IEC input targets. Keep an independent input
        // slot/offset: the same global is also exported through the output
        // snapshot for diagnostics, so sharing cField would alias two SHM areas.
        if (direction === 'input' && !item.isTime) {
            inputs.push({ ...item, cField: `var_in_global_${idx}` });
        }
        outputs.push(item);
    }

    // Первые 32 байта — системный заголовок + диагностика
    let offset = 32;
    const structFields = [];

    const placeField = (field) => {
        const padding = (field.align - (offset % field.align)) % field.align;
        if (padding > 0) {
            structFields.push(`    uint8_t _pad_${offset}[${padding}];`);
            offset += padding;
        }
        field.offset = offset;
        if (field.isTime) {
            field.offsetSec = offset;
            field.offsetNsec = offset + 8;
            structFields.push(`    int64_t ${field.cField}_sec; // ${field.name} (${field.iecType} seconds) @ ${offset}`);
            structFields.push(`    int64_t ${field.cField}_nsec; // ${field.name} (${field.iecType} nanoseconds) @ ${offset + 8}`);
        } else {
            structFields.push(`    ${field.cType} ${field.cField}; // ${field.name} (${field.iecType}${field.isRetain ? ' RETAIN' : ''}) @ ${offset}`);
        }
        offset += field.size;
    };

    inputs.forEach(placeField);
    outputs.forEach(placeField);

    // Each migratable output gets its own restore marker. A global restore bit
    // alone is insufficient: absent/new variables must keep config_init__ values.
    for (const field of outputs) {
        if (field.isTime) continue;
        field.restoreFlagOffset = offset;
        field.restoreFlagField = `restore_${field.cField}`;
        structFields.push(`    uint8_t ${field.restoreFlagField}; // per-variable Online Change restore marker @ ${offset}`);
        offset += 1;

        field.forceFlagOffset = offset;
        field.forceFlagField = `force_${field.cField}`;
        structFields.push(`    uint8_t ${field.forceFlagField}; // persistent Force marker @ ${offset}`);
        offset += 1;
        const forcePad = (field.align - (offset % field.align)) % field.align;
        if (forcePad) { structFields.push(`    uint8_t _pad_force_${field.cField}[${forcePad}];`); offset += forcePad; }
        field.forceValueOffset = offset;
        field.forceValueField = `force_value_${field.cField}`;
        structFields.push(`    ${field.cType} ${field.forceValueField}; // persistent Force value @ ${offset}`);
        offset += field.size;

        field.writeFlagOffset = offset;
        field.writeFlagField = `write_${field.cField}`;
        structFields.push(`    uint8_t ${field.writeFlagField}; // one-shot Online Write marker @ ${offset}`);
        offset += 1;
        const writePad = (field.align - (offset % field.align)) % field.align;
        if (writePad) { structFields.push(`    uint8_t _pad_write_${field.cField}[${writePad}];`); offset += writePad; }
        field.writeValueOffset = offset;
        field.writeValueField = `write_value_${field.cField}`;
        structFields.push(`    ${field.cType} ${field.writeValueField}; // one-shot Online Write value @ ${offset}`);
        offset += field.size;
    }

    const totalSize = Math.ceil(Math.max(offset, 64) / 64) * 64;
    const signature = JSON.stringify({
        inputs: inputs.map(i => [i.name, i.iecType, i.offset]),
        outputs: outputs.map(o => [o.name, o.fullPath, o.iecType, o.offset, o.restoreFlagOffset ?? null,
            o.forceFlagOffset ?? null, o.forceValueOffset ?? null, o.writeFlagOffset ?? null, o.writeValueOffset ?? null])
    });

    return {
        inputs,
        outputs,
        allVars: outputs,
        globalVariables,
        variableRegistry: outputs.map(({ name, rawName, fullPath, iecType, varClass, direction,
            declarationKind, scopeKind, ownerType, isPhysicalIoCandidate, isRetain, location,
            accessKind, globalName, isTime }) => ({
            name, rawName, fullPath, iecType, varClass, direction, declarationKind,
            scopeKind, ownerType, isPhysicalIoCandidate, isRetain, location,
            accessKind: accessKind || 'pou', globalName: globalName || null,
            isTime: !!isTime, displayUnit: isTime ? 'ms' : null, readOnly: !!isTime
        })),
        structFields,
        externStructs,
        totalSize,
        signature
    };
}

function generateCRuntime(meta, outputCPath, options = {}) {
    const configHeader = options.configHeader || 'STD_CONF.h';

    const externDecls = Array.from(meta.externStructs.entries())
        .map(([instName, typeName]) => `extern ${typeName} ${instName};`)
        .join('\n');

    const inputTempDecls = meta.inputs
        .map(f => `    ${f.cType} tmp_${f.cField} = (${f.cType})0;`)
        .join('\n');

    const readInputsCode = meta.inputs
        .map(f => `        tmp_${f.cField} = shm->${f.cField};`)
        .join('\n');

    const applyInputsCode = meta.inputs
        .map(f => {
            const valExpr = f.isBool ? `(tmp_${f.cField} ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))` : `tmp_${f.cField}`;
            if (f.accessKind === 'global') {
                return `                *(__GET_GLOBAL_${f.globalName}()) = ${valExpr};`;
            }
            return `                ${buildSetVarStatement(f, valExpr)}`;
        })
        .join('\n');

    const writeOutputsCode = meta.outputs
        .map(f => {
            if (f.accessKind === 'global') {
                const valueExpr = `(*__GET_GLOBAL_${f.globalName}())`;
                if (f.isTime) {
                    return `        shm->${f.cField}_sec = (int64_t)(${valueExpr}).tv_sec;\n        shm->${f.cField}_nsec = (int64_t)(${valueExpr}).tv_nsec;`;
                }
                return f.isBool
                    ? `        shm->${f.cField} = (${valueExpr} ? 1 : 0);`
                    : `        shm->${f.cField} = (${f.cType})${valueExpr};`;
            }
            const valueExpr = buildGetVarExpression(f);
            if (f.isTime) {
                return `        shm->${f.cField}_sec = (int64_t)(${valueExpr}).tv_sec;\n        shm->${f.cField}_nsec = (int64_t)(${valueExpr}).tv_nsec;`;
            }
            return f.isBool
                ? `        shm->${f.cField} = (${valueExpr} ? 1 : 0);`
                : `        shm->${f.cField} = (${f.cType})${valueExpr};`;
        })
        .join('\n');

    // State restore is limited to scalar VAR entries exported by MatIEC.
    // Hidden FB internals/timer implementation fields are not assumed present.
    const migratableOutputs = meta.outputs.filter(f => !f.isTime);
    const stateTempDecls = migratableOutputs
        .map(f => `    ${f.cType} state_${f.cField} = (${f.cType})0;\n    bool restore_${f.cField} = false;`)
        .join('\n');

    const readStateCode = migratableOutputs
        .map(f => `        restore_${f.cField} = shm->${f.restoreFlagField} != 0;\n        if (restore_${f.cField}) state_${f.cField} = shm->${f.cField};\n        shm->${f.restoreFlagField} = 0;`)
        .join('\n');

    const applyStateCode = migratableOutputs
        .map(f => {
            const valExpr = f.isBool
                ? `(state_${f.cField} ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))`
                : `state_${f.cField}`;
            let assignment;
            if (f.accessKind === 'global') {
                assignment = `if (!__IS_GLOBAL_${f.globalName}_FORCED()) *(__GET_GLOBAL_${f.globalName}()) = ${valExpr};`;
            } else {
                assignment = buildSetVarStatement(f, valExpr);
            }
            return `        if (restore_${f.cField}) { ${assignment} }`;
        })
        .join('\n');

    const commandableOutputs = migratableOutputs;
    const forceTempDecls = commandableOutputs.map(f =>
        `    ${f.cType} force_value_${f.cField} = (${f.cType})0;\n    bool force_active_${f.cField} = false;`
    ).join('\n');
    const writeTempDecls = commandableOutputs.map(f =>
        `    ${f.cType} write_value_${f.cField} = (${f.cType})0;\n    bool write_pending_${f.cField} = false;`
    ).join('\n');
    const forceReadCode = commandableOutputs.map(f =>
        `    force_active_${f.cField} = shm->${f.forceFlagField} != 0;\n    if (force_active_${f.cField}) force_value_${f.cField} = shm->${f.forceValueField};`
    ).join('\n');
    const writeReadCode = commandableOutputs.map(f =>
        `    write_pending_${f.cField} = shm->${f.writeFlagField} != 0;\n    if (write_pending_${f.cField}) { write_value_${f.cField} = shm->${f.writeValueField}; shm->${f.writeFlagField} = 0; }`
    ).join('\n');
    const commandAssignments = (mode) => commandableOutputs.map(f => {
        const value = mode === 'force' ? `force_value_${f.cField}` : `write_value_${f.cField}`;
        const active = mode === 'force' ? `force_active_${f.cField}` : `write_pending_${f.cField}`;
        const valExpr = f.isBool ? `(${value} ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))` : value;
        const assignment = f.accessKind === 'global'
            ? `*(__GET_GLOBAL_${f.globalName}()) = ${valExpr};`
            : buildSetVarStatement(f, valExpr);
        return `    if (${active}) { ${assignment} }`;
    }).join('\n');

    const cCode = `/* Автоматически сгенерировано SoftPLC Codegen v1.4 (MatIEC __GET_VAR/__SET_VAR + RETAIN + Diagnostics) */
    #if !defined(_WIN32) && !defined(__APPLE__)
#define _GNU_SOURCE
#endif
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <errno.h>
#include <limits.h>
#include "iec_std_lib.h"
#include "POUS.h"

#if defined(__has_include)
    #if __has_include("Config0.h")
        #include "Config0.h"
    #elif defined(PLC_CONFIG_HEADER)
        #include PLC_CONFIG_HEADER
    #else
        #include "${configHeader}"
    #endif
#elif defined(PLC_CONFIG_HEADER)
    #include PLC_CONFIG_HEADER
#else
    #include "${configHeader}"
#endif

#ifdef _WIN32
    #define WIN32_LEAN_AND_MEAN
    #include <windows.h>
    #define EXPORT __declspec(dllexport)
    static SRWLOCK shm_mutex = SRWLOCK_INIT;
    #define SHM_LOCK() AcquireSRWLockExclusive(&shm_mutex)
    #define SHM_UNLOCK() ReleaseSRWLockExclusive(&shm_mutex)
#elif defined(__APPLE__)
    #include <pthread.h>
    #include <time.h>
    #include <unistd.h>
    #include <mach/mach_time.h>
    #include <sched.h>
    #define EXPORT __attribute__((visibility("default")))
    static pthread_mutex_t shm_mutex = PTHREAD_MUTEX_INITIALIZER;
    #define SHM_LOCK() pthread_mutex_lock(&shm_mutex)
    #define SHM_UNLOCK() pthread_mutex_unlock(&shm_mutex)
#else
    #include <pthread.h>
    #include <time.h>
    #include <unistd.h>
    #include <sched.h>
    #define EXPORT __attribute__((visibility("default")))
    static pthread_mutex_t shm_mutex = PTHREAD_MUTEX_INITIALIZER;
    #define SHM_LOCK() pthread_mutex_lock(&shm_mutex)
    #define SHM_UNLOCK() pthread_mutex_unlock(&shm_mutex)
#endif

extern void config_init__(void);
extern void config_run__(unsigned long tick);
extern IEC_TIME __CURRENT_TIME;
extern unsigned long long common_ticktime__;

${externDecls}

#pragma pack(push, 1)
typedef struct {
    volatile uint32_t out_seq;        // 0..3
    volatile uint32_t in_seq;         // 4..7
    volatile uint32_t last_scan_us;  // 8..11
    volatile uint32_t max_scan_us;   // 12..15
    volatile uint32_t overrun_count; // 16..19
    volatile uint32_t target_cycle_us;// 20..23
    volatile int32_t last_jitter_us; // 24..27
    volatile uint32_t cmd_flags;     // bit 0 = reset max_scan_us; bit 1 = staged state restore
${meta.structFields.join('\n')}
} SharedMemoryLayout;
#pragma pack(pop)

static SharedMemoryLayout* shm = NULL;
static volatile bool is_running = false;
static volatile bool is_paused = false;
static volatile bool thread_ack_paused = false;
static bool thread_started = false;
static unsigned long current_tick = 0;

#ifdef _WIN32
    static HANDLE plc_thread = NULL;
#else
    static pthread_t plc_thread;
#endif

/* Единственная точка синхронизации C-потока ПЛК и Node.js.
   Не используем volatile/asm как замену межпоточной синхронизации. */
EXPORT void plc_shm_lock(void) { SHM_LOCK(); }
EXPORT void plc_shm_unlock(void) { SHM_UNLOCK(); }

static inline uint64_t get_monotonic_ns(void) {
#ifdef _WIN32
    LARGE_INTEGER freq;
    LARGE_INTEGER count;
    if (!QueryPerformanceFrequency(&freq) || freq.QuadPart <= 0) return 0;
    QueryPerformanceCounter(&count);
    uint64_t ticks = (uint64_t)count.QuadPart;
    uint64_t frequency = (uint64_t)freq.QuadPart;
    uint64_t whole = ticks / frequency;
    uint64_t remainder = ticks % frequency;
    return whole * 1000000000ULL +
           (remainder * 1000000000ULL) / frequency;
#elif defined(__APPLE__)
    static mach_timebase_info_data_t timebase = {0, 0};
    if (timebase.denom == 0) mach_timebase_info(&timebase);
    uint64_t ticks = mach_absolute_time();
    uint64_t whole = ticks / (uint64_t)timebase.denom;
    uint64_t remainder = ticks % (uint64_t)timebase.denom;
    return whole * (uint64_t)timebase.numer +
           (remainder * (uint64_t)timebase.numer) / (uint64_t)timebase.denom;
#else
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec;
#endif
}

static void apply_inputs_from_shm(uint32_t* last_in_seq) {
${inputTempDecls}
    uint32_t seq = 0;
    bool changed = false;
    SHM_LOCK();
    seq = shm->in_seq;
    if ((seq & 1) == 0 && seq != *last_in_seq) {
${readInputsCode}
        changed = true;
    }
    SHM_UNLOCK();

    if (changed) {
${applyInputsCode}
        *last_in_seq = seq;
    }
}

static void write_outputs_to_shm(void) {
    SHM_LOCK();
${writeOutputsCode}
    SHM_UNLOCK();
}

/* Consume a staged scalar state snapshot once, after config_init__. */
static void apply_state_from_shm(void) {
${stateTempDecls}
    bool restore = false;
    SHM_LOCK();
    restore = (shm->cmd_flags & 2U) != 0;
    if (restore) {
${readStateCode}
        shm->cmd_flags &= ~2U;
    }
    SHM_UNLOCK();

    if (restore) {
${applyStateCode}
    }
}

/* Force is applied by the native PLC thread, not by an asynchronous JS write. */
static void apply_force_from_shm(void) {
${forceTempDecls}
    SHM_LOCK();
${forceReadCode}
    SHM_UNLOCK();
${commandAssignments('force')}
}

/* Online Write is a one-shot command, consumed once before the next PLC scan. */
static void apply_online_writes_from_shm(void) {
${writeTempDecls}
    SHM_LOCK();
${writeReadCode}
    SHM_UNLOCK();
${commandAssignments('write')}
}

static void run_plc_cycle_loop(void) {
    uint64_t cycle_ns = (common_ticktime__ > 0) ? common_ticktime__ : 10000000ULL;
    SHM_LOCK();
    shm->target_cycle_us = (uint32_t)(cycle_ns / 1000ULL);
    SHM_UNLOCK();

    uint64_t next_tick_ns = get_monotonic_ns();
    uint32_t last_in_seq = 0;

    while (1) {
        SHM_LOCK();
        bool running_now = is_running;
        bool paused_now = is_paused;
        thread_ack_paused = paused_now;
        SHM_UNLOCK();
        if (!running_now) break;
        if (paused_now) {
#ifdef _WIN32
            Sleep(1);
#else
            usleep(500);
#endif
            next_tick_ns = get_monotonic_ns();
            continue;
        }
        uint64_t scan_start_ns = get_monotonic_ns();
        SHM_LOCK();
        int64_t jitter_ns;
        if (scan_start_ns >= next_tick_ns) {
            uint64_t late_ns = scan_start_ns - next_tick_ns;
            jitter_ns = late_ns > (uint64_t)INT64_MAX ? INT64_MAX : (int64_t)late_ns;
        } else {
            uint64_t early_ns = next_tick_ns - scan_start_ns;
            jitter_ns = early_ns > (uint64_t)INT64_MAX ? INT64_MIN : -(int64_t)early_ns;
        }
        int64_t jitter_us = jitter_ns / 1000LL;
        if (jitter_us > INT32_MAX) jitter_us = INT32_MAX;
        if (jitter_us < INT32_MIN) jitter_us = INT32_MIN;
        shm->last_jitter_us = (int32_t)jitter_us;
        if (shm->cmd_flags & 1U) {
            shm->max_scan_us = 0;
            shm->cmd_flags &= ~1U;
        }
        SHM_UNLOCK();

        // 1. Читаем входы и восстановленные RETAIN-значения из SharedArrayBuffer
        apply_inputs_from_shm(&last_in_seq);
        apply_online_writes_from_shm();
        apply_force_from_shm();

        // 2. Обновляем системное время МЭК
        __CURRENT_TIME.tv_sec  = (long)(scan_start_ns / 1000000000ULL);
        __CURRENT_TIME.tv_nsec = (long)(scan_start_ns % 1000000000ULL);

        // 3. Выполняем скан ПЛК
        config_run__(current_tick++);
        // Reassert after logic: a normal assignment cannot leave the variable
        // changed at the end of the scan. Reads after an assignment within this
        // same scan are not intercepted (see README semantics/limitations).
        apply_force_from_shm();

        // 4. Выгружаем выходы и актуальные значения RETAIN-переменных
        write_outputs_to_shm();

        // 5. Диагностика и Watchdog
        uint64_t scan_end_ns = get_monotonic_ns();
        uint64_t elapsed_ns = scan_end_ns - scan_start_ns;
        uint32_t elapsed_us = (uint32_t)(elapsed_ns / 1000ULL);

        SHM_LOCK();
        shm->last_scan_us = elapsed_us;
        if (elapsed_us > shm->max_scan_us) {
            shm->max_scan_us = elapsed_us;
        }
        if (elapsed_ns > cycle_ns) {
            shm->overrun_count++;
        }
        shm->out_seq++;
        SHM_UNLOCK();

        // 7. Планирование следующего такта
        next_tick_ns += cycle_ns;
        if (scan_end_ns > next_tick_ns) {
            next_tick_ns = scan_end_ns + cycle_ns;
        }
#ifdef _WIN32
        uint64_t current = get_monotonic_ns();
        if (next_tick_ns > current) {
            DWORD sleep_ms = (DWORD)((next_tick_ns - current) / 1000000ULL);
            if (sleep_ms > 0) Sleep(sleep_ms);
            while (get_monotonic_ns() < next_tick_ns) {}
        }
#elif defined(__APPLE__)
        uint64_t current = get_monotonic_ns();
        if (next_tick_ns > current) {
            uint64_t diff_ns = next_tick_ns - current;
            struct timespec req;
            req.tv_sec = (time_t)(diff_ns / 1000000000ULL);
            req.tv_nsec = (long)(diff_ns % 1000000000ULL);
            while (nanosleep(&req, &req) != 0 && errno == EINTR) {
                /* Continue the remaining relative sleep after a signal. */
            }
        }
#else
        struct timespec ts;
        ts.tv_sec  = (time_t)(next_tick_ns / 1000000000ULL);
        ts.tv_nsec = (long)(next_tick_ns % 1000000000ULL);
        while (clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, NULL) == EINTR) {
            /* Absolute deadline is unchanged after an interrupted wait. */
        }
#endif
    }
}

#ifdef _WIN32
static DWORD WINAPI thread_entry(LPVOID arg) { (void)arg; run_plc_cycle_loop(); return 0; }
#else
static void* thread_entry(void* arg) { (void)arg; run_plc_cycle_loop(); return NULL; }
#endif

EXPORT void plc_init_only(void* shared_buffer_ptr) {
    shm = (SharedMemoryLayout*)shared_buffer_ptr;
    config_init__();
    uint32_t dummy_seq = 0;
    apply_inputs_from_shm(&dummy_seq);
    apply_state_from_shm();
    apply_online_writes_from_shm();
    apply_force_from_shm();
    write_outputs_to_shm();
}

EXPORT void plc_start(void* shared_buffer_ptr, unsigned long start_tick) {
    if (!shared_buffer_ptr) return;
    /* Initialize platform clock conversion before the PLC thread starts. */
    (void)get_monotonic_ns();
    SHM_LOCK();
    if (is_running || thread_started) { SHM_UNLOCK(); return; }
    is_running = true;
    is_paused = false;
    thread_ack_paused = false;
    SHM_UNLOCK();
    current_tick = start_tick;
    plc_init_only(shared_buffer_ptr);
#ifdef _WIN32
    plc_thread = CreateThread(NULL, 0, thread_entry, NULL, 0, NULL);
    if (plc_thread) {
        SHM_LOCK();
        thread_started = true;
        SHM_UNLOCK();
        SetThreadPriority(plc_thread, THREAD_PRIORITY_HIGHEST);
    } else {
        SHM_LOCK();
        is_running = false;
        SHM_UNLOCK();
    }
#else
    if (pthread_create(&plc_thread, NULL, thread_entry, NULL) == 0) {
        SHM_LOCK();
        thread_started = true;
        SHM_UNLOCK();
    } else {
        SHM_LOCK();
        is_running = false;
        SHM_UNLOCK();
    }
#endif
}

EXPORT int plc_pause(void) {
    SHM_LOCK();
    if (!is_running || !thread_started) { SHM_UNLOCK(); return 0; }
    if (is_paused && thread_ack_paused) { SHM_UNLOCK(); return 1; }
    is_paused = true;
    /* A previous pause acknowledgement must never satisfy a new request. */
    thread_ack_paused = false;
    SHM_UNLOCK();

    const uint64_t timeout_ns = 5000000000ULL;
    const uint64_t started_ns = get_monotonic_ns();
    for (;;) {
        SHM_LOCK();
        bool running_now = is_running;
        bool acknowledged = thread_ack_paused;
        SHM_UNLOCK();
        if (!running_now) return 0;
        if (acknowledged) return 1;
        if (get_monotonic_ns() - started_ns >= timeout_ns) {
            SHM_LOCK();
            if (is_running) {
                is_paused = false;
                thread_ack_paused = false;
            }
            SHM_UNLOCK();
            return 0;
        }
#ifdef _WIN32
        Sleep(0);
#else
        sched_yield();
#endif
    }
}

EXPORT void plc_resume(void) {
    SHM_LOCK();
    is_paused = false;
    thread_ack_paused = false;
    SHM_UNLOCK();
}

EXPORT int plc_is_running(void) {
    SHM_LOCK();
    int result = (is_running && thread_started) ? 1 : 0;
    SHM_UNLOCK();
    return result;
}

EXPORT unsigned long plc_get_tick(void) {
    return current_tick;
}

EXPORT void plc_stop(void) {
    SHM_LOCK();
    if (!is_running) { SHM_UNLOCK(); return; }
    is_running = false;
    is_paused = false;
    bool join_thread = thread_started;
    SHM_UNLOCK();
#ifdef _WIN32
    if (join_thread && plc_thread) {
        WaitForSingleObject(plc_thread, INFINITE);
        CloseHandle(plc_thread);
        plc_thread = NULL;
    }
#else
    if (join_thread) pthread_join(plc_thread, NULL);
#endif
    SHM_LOCK();
    thread_started = false;
    shm = NULL;
    SHM_UNLOCK();
}
`;
    fs.writeFileSync(outputCPath, cCode, 'utf-8');
}
function formatIecTimeMilliseconds(seconds, nanoseconds) {
    // Use BigInt so long/int width and large durations do not lose precision.
    const totalNs = seconds * 1000000000n + nanoseconds;
    const negative = totalNs < 0n;
    const absNs = negative ? -totalNs : totalNs;
    const wholeMs = absNs / 1000000n;
    // Show milliseconds to microsecond precision (3 fractional digits).
    const fractionalUs = (absNs % 1000000n) / 1000n;
    const fraction = fractionalUs.toString().padStart(3, '0').replace(/0+$/, '');
    const sign = negative ? '-' : '';
    return `${sign}${wholeMs.toString()}${fraction ? `.${fraction}` : ''} ms`;
}

function createMemoryBridge(meta, fns, existingSab = null) {
    if (!fns || typeof fns.plc_shm_lock !== 'function' ||
        typeof fns.plc_shm_unlock !== 'function') {
        throw new Error('Native shared-memory lock functions are not bound');
    }

    const sab = existingSab || new SharedArrayBuffer(meta.totalSize);
    if (sab.byteLength < meta.totalSize) {
        throw new Error(`SharedArrayBuffer too small: ${sab.byteLength}, required: ${meta.totalSize}`);
    }
    const sharedBuf = Buffer.from(sab);
    const dataView = new DataView(sab);
    const commandable = (meta.outputs || []).filter(f => !f.isTime);
    const byName = new Map();
    for (const field of commandable) {
        for (const key of [field.name, field.fullPath, field.rawName]) {
            if (key) byName.set(String(key).toUpperCase(), field);
        }
    }
    function resolveCommandField(name) {
        const field = byName.get(String(name || '').trim().toUpperCase());
        if (!field) throw new Error(`Переменная не найдена или не поддерживается для записи: ${name}`);
        return field;
    }

    function withLock(callback) {
        fns.plc_shm_lock();
        try {
            return callback();
        } finally {
            fns.plc_shm_unlock();
        }
    }

    function readHeader() {
        return withLock(() => ({
            outSeq: dataView.getUint32(0, true),
            inSeq: dataView.getUint32(4, true),
            lastScanUs: dataView.getUint32(8, true),
            maxScanUs: dataView.getUint32(12, true),
            overrunCount: dataView.getUint32(16, true),
            targetCycleUs: dataView.getUint32(20, true),
            lastJitterUs: dataView.getInt32(24, true)
        }));
    }

    return {
        sab,
        sharedBuf,

        writeInputs(valuesObj) {
            if (!valuesObj || typeof valuesObj !== 'object') return;
            withLock(() => {
                const targets = meta.inputs || [];
                const mapByUpper = new Map();
                for (const field of targets) {
                    for (const key of [field.name, field.fullPath, field.rawName]) {
                        if (key) mapByUpper.set(String(key).trim().toUpperCase(), field);
                    }
                }
                let written = 0;
                for (const [rawKey, rawVal] of Object.entries(valuesObj)) {
                    if (rawVal === undefined) continue;
                    const field = mapByUpper.get(String(rawKey).trim().toUpperCase());
                    if (!field) continue;
                    dataView[field.write](field.offset, coerceValue(field, rawVal), true);
                    written++;
                }
                // One sequence increment publishes one coherent input snapshot.
                if (written > 0) {
                    const seq = dataView.getUint32(4, true);
                    dataView.setUint32(4, (seq + 2) >>> 0, true);
                }
                return written;
            });
        },

        setForce(name, value, enabled = true) {
            const field = resolveCommandField(name);
            return withLock(() => {
                if (enabled) {
                    dataView[field.write](field.forceValueOffset, coerceValue(field, value), true);
                    dataView.setUint8(field.forceFlagOffset, 1);
                } else {
                    dataView.setUint8(field.forceFlagOffset, 0);
                }
                return { name: field.name, fullPath: field.fullPath, forced: !!enabled };
            });
        },

        writeVariable(name, value) {
            const field = resolveCommandField(name);
            return withLock(() => {
                dataView[field.write](field.writeValueOffset, coerceValue(field, value), true);
                dataView.setUint8(field.writeFlagOffset, 1);
                return { name: field.name, fullPath: field.fullPath, queued: true };
            });
        },

        readOutputs() {
            return withLock(() => {
                const result = {};
                for (const field of meta.outputs || []) {
                    if (field.isTime) {
                        const seconds = dataView.getBigInt64(field.offsetSec, true);
                        const nanoseconds = dataView.getBigInt64(field.offsetNsec, true);
                        result[field.name] = formatIecTimeMilliseconds(seconds, nanoseconds);
                        continue;
                    }
                    const raw = dataView[field.read](field.offset, true);
                    result[field.name] = field.isBool ? raw === 1 : raw;
                }
                return result;
            });
        },

        readRetainSnapshot() {
            return withLock(() => {
                const result = {};
                for (const field of meta.outputs || []) {
                    if (!field.isRetain || field.isTime) continue;
                    const raw = dataView[field.read](field.offset, true);
                    result[field.name] = field.isBool ? raw === 1 : raw;
                }
                return result;
            });
        },

        // Snapshot all scalar VAR values represented in meta.outputs.
        // Full IEC paths and exact IEC types are migration identities.
        readStateSnapshot() {
            return withLock(() => {
                const state = {};
                for (const field of meta.outputs || []) {
                    if (field.isTime) continue; // read-only diagnostic state, not scalar migration
                    const raw = dataView[field.read](field.offset, true);
                    state[field.fullPath] = {
                        iecType: field.iecType,
                        value: field.isBool ? raw === 1 : raw
                    };
                }
                return state;
            });
        },

        // Stage a previous snapshot for consumption after config_init__().
        // No implicit IEC type conversions are performed.
        writeStateSnapshot(snapshot) {
            if (!snapshot || typeof snapshot !== 'object') {
                return { restored: 0, skipped: 0 };
            }
            return withLock(() => {
                let restored = 0;
                let skipped = 0;
                // Clear the global staged-restore bit before publishing this snapshot.
                // Bit 0 (diagnostic reset) is owned by a different command path.
                dataView.setUint32(28, dataView.getUint32(28, true) & ~2, true);
                for (const field of meta.outputs || []) {
                    if (field.isTime) continue;
                    dataView.setUint8(field.restoreFlagOffset, 0);
                    const entry = snapshot[field.fullPath];
                    if (!entry || entry.iecType !== field.iecType ||
                        entry.value === undefined) {
                        skipped++;
                        continue;
                    }
                    dataView[field.write](
                        field.offset,
                        coerceValue(field, entry.value),
                        true
                    );
                    dataView.setUint8(field.restoreFlagOffset, 1);
                    restored++;
                }
                if (restored > 0) {
                    const flags = dataView.getUint32(28, true);
                    dataView.setUint32(28, flags | 2, true);
                }
                return { restored, skipped };
            });
        },

        readDiagnostics() {
            const h = readHeader();
            return {
                outSeq: h.outSeq,
                inSeq: h.inSeq,
                lastScanUs: h.lastScanUs,
                maxScanUs: h.maxScanUs,
                overrunCount: h.overrunCount,
                targetCycleUs: h.targetCycleUs,
                lastJitterUs: h.lastJitterUs
            };
        },

        resetDiagnostics() {
            withLock(() => {
                dataView.setUint32(28, dataView.getUint32(28, true) | 1, true);
            });
        }
    };
}

module.exports = { parseVariablesCsv, generateCRuntime, createMemoryBridge };