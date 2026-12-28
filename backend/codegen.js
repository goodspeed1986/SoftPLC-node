const fs = require('fs');
const path = require('path');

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

function stableDescriptorId(fullPath, iecType) {
    // FNV-1a 64-bit over normalized IEC path + type. Stable across builds.
    const input = `${String(fullPath || '').trim().toUpperCase()}|${String(iecType || '').trim().toUpperCase()}`;
    let hash = 0xcbf29ce484222325n;
    for (let i = 0; i < input.length; i++) {
        hash ^= BigInt(input.charCodeAt(i));
        hash = BigInt.asUintN(64, hash * 0x100000001b3n);
    }
    return hash.toString(16).padStart(16, '0');
}

function parseVariablesCsv(csvPath, retainVarNames = new Set(), variableDeclarations = [], structuredTypes = {}, previousMeta = null) {
    const content = fs.readFileSync(csvPath, 'utf-8');
    // MatIEC versions may concatenate multiple CSV records onto one physical
    // line (notably after ARRAY OF STRUCT entries). Split at the record index
    // + kind boundary, not only at newline characters. A semicolon is required
    // before the boundary so numeric array indices inside IEC paths are safe.
    const normalizedContent = content.replace(/\r/g, '');
    const logicalContent = normalizedContent.replace(/(?<=;)(?=\d+;(?:VAR|FB|EXT);)/g, '\n');
    const lines = logicalContent.split(/\n/).filter(l => l.trim() && !l.trim().startsWith('//'));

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
    const typeDefs = structuredTypes && typeof structuredTypes === 'object' ? structuredTypes : {};

    // MatIEC VARIABLES.csv may expose the implementation storage of an IEC
    // array as ordinary VAR rows, for example:
    //   BOOLARR.value.table[0]
    // These are not IEC variables. They are implementation details of the
    // __DECLARE_ARRAY_TYPE_WRAPPER / __DECLARE_ARRAY_TYPE representation.
    // Resolve the IEC declaration path (including nested STRUCT fields) before
    // accepting such a row, so a user STRUCT field named VALUE is not discarded.
    const isMatIECArrayStoragePath = (ownerType, relParts) => {
        if (!ownerType || !Array.isArray(relParts) || relParts.length < 3) return false;
        const ownerDeclarations = declarations.filter(d =>
            String(d.scopeKind || '').toLowerCase() === 'pou' &&
            String(d.pouName || '').trim().toUpperCase() === String(ownerType).toUpperCase()
        );
        let declaration = ownerDeclarations.find(d =>
            String(d.name || '').trim().toUpperCase() === String(relParts[0] || '').toUpperCase()
        );
        if (!declaration) return false;

        let typeName = String(declaration.iecType || '').trim().toUpperCase();
        let pathIndex = 1;
        const visited = new Set();
        while (typeName && pathIndex < relParts.length) {
            // The `value.table[index]` pair is the C/MatIEC storage layout
            // of an IEC ARRAY wrapper, not part of its public IEC path.
            if (/^ARRAY\s*\[/i.test(typeName)) {
                return String(relParts[pathIndex] || '').toLowerCase() === 'value' &&
                    /^table\[\s*-?\d+\s*\]$/i.test(String(relParts[pathIndex + 1] || ''));
            }

            const fields = typeDefs[typeName];
            if (!Array.isArray(fields)) return false;
            const fieldName = String(relParts[pathIndex] || '').toUpperCase();
            const field = fields.find(f =>
                String(f.name || '').trim().toUpperCase() === fieldName
            );
            if (!field) return false;
            typeName = String(field.type || '').trim().toUpperCase();
            pathIndex++;
        }
        return false;
    };

    const pouInstanceTypeByPath = new Map();
    const pouInstancesByType = new Map();

    const registerPouInstancePath = (instancePath, pouType) => {
        const normalizedPath = String(instancePath || '').trim().toUpperCase();
        const normalizedType = String(pouType || '').trim().toUpperCase();
        if (!normalizedPath || !normalizedType) return;
        const parts = normalizedPath.split('.');
        if (parts.length < 3) return;
        // First three path components identify the MatIEC resource instance;
        // remaining components identify nested FB instances inside that POU.
        pouInstanceTypeByPath.set(normalizedPath, normalizedType);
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
        if (parts.length >= 3 && pouType) {
            if (parts.length === 3) externStructs.set(`${parts[1]}__${parts[2]}`, pouType);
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
            if (parts.length >= 3 && pouType) {
                if (parts.length === 3) externStructs.set(`${parts[1]}__${parts[2]}`, pouType);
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

        const ownerMatches = Array.from(pouInstanceTypeByPath.entries())
            .filter(([instancePath]) => fullPath.startsWith(`${instancePath}.`))
            .sort((a, b) => b[0].length - a[0].length);
        const ownerInstancePath = ownerMatches.length ? ownerMatches[0][0] : null;
        const ownerType = ownerMatches.length ? ownerMatches[0][1] : null;
        const relParts = ownerInstancePath
            ? fullPath.slice(ownerInstancePath.length + 1).split('.')
            : parts.slice(3);
        if (relParts.length === 0) continue;

        // Drop only rows that follow a declared IEC ARRAY into MatIEC's
        // internal `value.table[index]` storage. Composite expansion below
        // recreates the public IEC paths (ARRAY[lowerBound]...), with the
        // correct C addresses and stable descriptor IDs.
        if (ownerType && isMatIECArrayStoragePath(ownerType, relParts)) continue;

        // MatIEC may flatten ARRAY OF STRUCT internals into the containing
        // POU namespace, e.g. MAIN.BOOLARR.value.table[0], even though BOOLARR
        // is actually a member of TEST and MAIN only declares MYTEST.
        // Validate the first member path component for every row, not just
        // one-component paths. This also removes flattened ENABLED/VALUE rows.
        // Built-in FBs (TON, R_TRIG, ...) may have no source declarations in
        // variableDeclarations; in that case retain their compiler CSV fields.
        if (ownerType) {
            const ownerDeclarations = declarations.filter(d =>
                String(d.scopeKind || '').toLowerCase() === 'pou' &&
                String(d.pouName || '').trim().toUpperCase() === ownerType
            );
            if (ownerDeclarations.length > 0) {
                const rootMember = String(relParts[0] || '').trim().toUpperCase();
                const declaredRootMember = ownerDeclarations.some(d =>
                    String(d.name || '').trim().toUpperCase() === rootMember
                );
                if (!declaredRootMember) continue;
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

    const maxLeaves = 4096;
    let generatedLeaves = 0;

    // IEC composite declarations are expanded recursively into scalar leaves.
    // Supports scalar STRUCTs, one-dimensional arrays, comma-dimension arrays,
    // nested STRUCTs and arrays declared as STRUCT fields. Nested ARRAY OF ARRAY
    // type layers are rejected until their exact MatIEC typedef layout is known.
    const unsupportedCompositeDeclarations = [];
    const parseArrayType = (typeText) => {
        let rest = String(typeText || '').trim();
        const dimensions = [];
        const m = rest.match(/^ARRAY\s*\[\s*([^\]]+)\s*\]\s+OF\s+(.+)$/i);
        if (!m) {
            if (/^ARRAY\b/i.test(rest)) return { unsupported: 'invalid-array-declaration' };
            return { dimensions: [], elementType: rest.toUpperCase() };
        }
        const bounds = m[1].split(',').map(x => x.trim());
        for (const bound of bounds) {
            const range = bound.match(/^(-?\d+)\s*\.\.\s*(-?\d+)$/);
            if (!range) return { unsupported: 'non-constant-array-bound' };
            const lo = Number(range[1]);
            const hi = Number(range[2]);
            if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi) || hi < lo) {
                return { unsupported: 'invalid-array-bound' };
            }
            if (hi - lo + 1 > 256) return { unsupported: 'array-dimension-over-256' };
            dimensions.push({ lo, hi });
        }
        rest = m[2].trim();
        if (/^ARRAY\b/i.test(rest)) {
            return { unsupported: 'nested-array-of-array-requires-matiec-layout' };
        }
        return { dimensions, elementType: rest.toUpperCase() };
    };

    const expandDeclaredType = (typeText, fullPath, cRoot, cVar, cMember, stack, depth) => {
        if (depth > 16 || generatedLeaves >= maxLeaves) return [];
        const parsed = parseArrayType(typeText);
        if (!parsed || parsed.unsupported) {
            if (parsed && parsed.unsupported) unsupportedCompositeDeclarations.push({ path: fullPath, type: String(typeText || ''), reason: parsed.unsupported });
            return [];
        }
        const { dimensions, elementType } = parsed;
        const out = [];

        const expandAt = (dimIndex, fullBase, memberBase, nextDepth) => {
            if (generatedLeaves >= maxLeaves) return;
            if (dimIndex < dimensions.length) {
                const { lo, hi } = dimensions[dimIndex];
                for (let n = lo; n <= hi && generatedLeaves < maxLeaves; n++) {
                    const cIndex = dimIndex === 0
                        ? `.table[(${n}) - (${lo})]`
                        : `[(${n}) - (${lo})]`;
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
                    iecType: elementType,
                    // ARRAY OF elementary types uses __DECLARE_ARRAY_TYPE_WRAPPER:
                    // each table element is an IEC wrapper with .value/.flags.
                    // STRUCT members are plain IEC fields and must not be dereferenced this way.
                    wrappedLeaf: dimensions.length > 0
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
                const parsedFieldType = parseArrayType(fieldType);
                // MatIEC emits STRUCT members as their declared C type directly.
                // An ARRAY member inside a STRUCT is therefore the raw
                // __ARRAY_OF_* object (field.table[]), NOT an IEC variable
                // wrapper (__IEC___ARRAY_OF_*_t with field.value.table[]).
                // The array's elements are still __IEC_<base>_t wrappers when
                // __DECLARE_ARRAY_TYPE_WRAPPER is used, so wrappedLeaf remains
                // true and descriptor generation appends .value/.flags to each
                // table element.
                const fieldMember = `${memberBase}.${fieldName}`;
                expandDeclaredType(
                    fieldType,
                    `${fullBase}.${fieldName}`,
                    cRoot,
                    cVar,
                    fieldMember,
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
        if (parsedRoot.unsupported) {
            unsupportedCompositeDeclarations.push({ path: `${declaration.pouName}.${declaration.name}`, type: declaredType, reason: parsedRoot.unsupported });
            continue;
        }
        const rootType = parsedRoot.elementType;
        // Scalar declarations are already collected from VARIABLES.csv.
        if (TYPE_MAP[rootType] && parsedRoot.dimensions.length === 0) continue;
        if (!TYPE_MAP[rootType] && !Array.isArray(typeDefs[rootType])) continue;

        const instances = instancesByPou.get(String(declaration.pouName).toUpperCase()) || [];
        for (const instancePath of instances) {
            const rootName = String(declaration.name || '').trim().toUpperCase();
            if (!rootName) continue;
            const parts = instancePath.split('.');
            if (parts.length < 3) continue;
            const cRoot = `${parts[1]}__${parts[2]}`;
            const instanceMemberPrefix = parts.slice(3).join('.');
            const cVar = instanceMemberPrefix ? `${instanceMemberPrefix}.${rootName}` : rootName;
            const basePath = `${instancePath}.${rootName}`;

            const leaves = expandDeclaredType(
                declaredType,
                basePath,
                cRoot,
                cVar,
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
                    wrappedLeaf: !!leaf.wrappedLeaf,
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
    // IEC-объекты. Для скаляров используем accessor API; составные GVL
    // раскрываем по тем же правилам, но через указатель __GET_GLOBAL_name().
    for (const declaration of globalDeclarations) {
        const globalName = String(declaration.name || '').toUpperCase();
        const iecType = String(declaration.iecType || '').toUpperCase();
        const typeInfo = TYPE_MAP[iecType];
        if (!globalName || !iecType) continue;
        const location = declaration.location || null;
        const direction = location && /^%I/i.test(location)
            ? 'input'
            : (location && /^%Q/i.test(location) ? 'output' : 'global');
        const fullPath = `${declaration.configurationName || 'CONFIGURATION'}.${globalName}`;
        const isRetain = !!declaration.isRetain || retainUpper.has(globalName);

        if (typeInfo) {
            const idx = fieldCounter++;
            const item = {
                name: globalName, rawName: globalName, fullPath, cField: `var_out_${idx}`,
                cExpr: `__GET_GLOBAL_${globalName}()`, accessKind: 'global', globalName,
                iecType, varClass: 'GLOBAL', direction, declarationKind: 'VAR_GLOBAL',
                scopeKind: 'global', ownerType: declaration.configurationName || null,
                isPhysicalIoCandidate: true, location, isRetain, ...typeInfo
            };
            globalVariables.push(item);
            if (!item.isTime && (direction === 'input' || isRetain)) {
                inputs.push({ ...item, cField: `var_in_global_${idx}` });
            }
            outputs.push(item);
            continue;
        }

        const parsed = parseArrayType(iecType);
        const rootType = parsed && !parsed.unsupported ? parsed.elementType : null;
        if (!rootType || (!TYPE_MAP[rootType] && !Array.isArray(typeDefs[rootType]))) {
            if (parsed && parsed.unsupported) unsupportedCompositeDeclarations.push({ path: fullPath, type: iecType, reason: parsed.unsupported });
            continue;
        }

        const leaves = expandDeclaredType(iecType, fullPath, null, null, '', new Set(), 0);
        for (const leaf of leaves) {
            const leafTypeInfo = TYPE_MAP[leaf.iecType];
            if (!leafTypeInfo) continue;
            const idx = fieldCounter++;
            const leafName = leaf.fullPath.split('.').pop() || globalName;
            const item = {
                name: leaf.fullPath.slice(fullPath.length + (leaf.fullPath === fullPath ? 0 : 1)),
                rawName: leafName, fullPath: leaf.fullPath.toUpperCase(),
                cField: `var_out_${idx}`, cExpr: `__GET_GLOBAL_${globalName}()`,
                cMember: leaf.cMember || '', wrappedLeaf: !!leaf.wrappedLeaf,
                accessKind: 'global-composite', globalName, iecType: leaf.iecType,
                varClass: 'GLOBAL', direction, declarationKind: 'VAR_GLOBAL',
                scopeKind: 'global', ownerType: declaration.configurationName || null,
                isPhysicalIoCandidate: true, location, isRetain, ...leafTypeInfo
            };
            globalVariables.push(item);
            if (!item.isTime && (direction === 'input' || isRetain)) {
                inputs.push({ ...item, cField: `var_in_global_${idx}` });
            }
            outputs.push(item);
        }
    }

    // Keep descriptor order stable across Online Change:
    // variables that existed in the previous generation retain their table
    // positions; genuinely new/type-changed variables are appended.
    const previousRegistry = Array.isArray(previousMeta && previousMeta.variableRegistry)
        ? previousMeta.variableRegistry : [];
    const previousOrder = new Map();
    previousRegistry.forEach((v, i) => {
        const key = `${String(v.fullPath || '').toUpperCase()}|${String(v.iecType || '').toUpperCase()}`;
        if (key !== '|') previousOrder.set(key, i);
    });
    const originalOutputOrder = new Map(outputs.map((v, i) => [v, i]));
    const descriptorKey = (v) =>
        `${String(v.fullPath || '').toUpperCase()}|${String(v.iecType || '').toUpperCase()}`;
    outputs.sort((a, b) => {
        const ai = previousOrder.has(descriptorKey(a)) ? previousOrder.get(descriptorKey(a)) : Number.MAX_SAFE_INTEGER;
        const bi = previousOrder.has(descriptorKey(b)) ? previousOrder.get(descriptorKey(b)) : Number.MAX_SAFE_INTEGER;
        if (ai !== bi) return ai - bi;
        return (originalOutputOrder.get(a) || 0) - (originalOutputOrder.get(b) || 0);
    });

    // Первые 64 байта — фиксированный ABI-заголовок и диагностика.
    let offset = 64;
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
        // TIME (including timer internals) is restorable, but has no Force/Write slots.
        field.restoreFlagOffset = offset;
        field.restoreFlagField = `restore_${field.cField}`;
        structFields.push(`    uint8_t ${field.restoreFlagField}; // per-variable Online Change restore marker @ ${offset}`);
        offset += 1;
        if (field.isTime) continue;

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
        unsupportedCompositeDeclarations,
        variableRegistry: outputs.map(({ name, rawName, fullPath, iecType, varClass, direction,
            declarationKind, scopeKind, ownerType, isPhysicalIoCandidate, isRetain, location,
            accessKind, globalName, isTime }, descriptorIndex) => ({
            name, rawName, fullPath, iecType, varClass, direction, declarationKind,
            scopeKind, ownerType, isPhysicalIoCandidate, isRetain, location,
            accessKind: accessKind || 'pou', globalName: globalName || null,
            descriptorIndex,
            descriptorId: stableDescriptorId(fullPath, iecType),
            isTime: !!isTime, displayUnit: isTime ? 'ms' : null, readOnly: !!isTime
        })),
        structFields,
        externStructs,
        totalSize,
        signature
    };
}


function generateCRuntime(meta, outputCPath, options = {}) {
    const outDir = path.dirname(outputCPath);
    const configHeader = options.configHeader || 'STD_CONF.h';
    const externDecls = Array.from(meta.externStructs.entries())
        .map(([instName, typeName]) => `extern ${typeName} ${instName};`)
        .join('\n');

    // Keep the existing SharedArrayBuffer ABI: a 32-byte diagnostic header,
    // followed by the fields/command slots described by meta offsets.
    const runtimeCode = `/* SoftPLC runtime shell. Variable exchange lives in plc_shm.c. */
#if !defined(_WIN32) && !defined(__APPLE__)
#define _GNU_SOURCE
#endif
#include <stdint.h>
#include <stdbool.h>
#include <errno.h>
#include <limits.h>
#include <time.h>
#ifdef _WIN32
  #include <windows.h>
  #define EXPORT __declspec(dllexport)
#else
  #include <unistd.h>
  #include <sched.h>
  #include <pthread.h>
  #include <string.h>
  #ifdef __linux__
    #include <sys/mman.h>
    #include <link.h>
  #elif defined(__APPLE__)
    #include <sys/mman.h>
    #include <dlfcn.h>
    #include <mach-o/dyld.h>
    #include <mach-o/loader.h>
  #endif
  #if defined(__GNUC__)
    #define EXPORT __attribute__((visibility("default")))
  #else
    #define EXPORT
  #endif
#endif
#ifdef __APPLE__
#include <mach/mach_time.h>
#endif
#include "plc_shm.h"
#include "iec_std_lib.h"

extern void config_init__(void);
extern void config_run__(unsigned long tick);
extern IEC_TIME __CURRENT_TIME;
extern unsigned long long common_ticktime__;

static volatile bool is_running = false;
static volatile bool is_paused = false;
static volatile bool thread_ack_paused = false;
static bool thread_started = false;
static unsigned long current_tick = 0;

#ifndef PLC_SCAN_STACK_SIZE
#define PLC_SCAN_STACK_SIZE (1024U * 1024U)
#endif

#ifdef _WIN32
static HANDLE plc_thread = NULL;
#else
static pthread_t plc_thread;
#endif

static uint64_t get_monotonic_ns(void) {
#ifdef _WIN32
    LARGE_INTEGER freq, count;
    if (!QueryPerformanceFrequency(&freq) || freq.QuadPart <= 0) return 0;
    QueryPerformanceCounter(&count);
    uint64_t ticks = (uint64_t)count.QuadPart;
    uint64_t frequency = (uint64_t)freq.QuadPart;
    return (ticks / frequency) * 1000000000ULL +
           ((ticks % frequency) * 1000000000ULL) / frequency;
#elif defined(__APPLE__)
    static mach_timebase_info_data_t tb = {0, 0};
    if (tb.denom == 0) mach_timebase_info(&tb);
    uint64_t ticks = mach_absolute_time();
    return (ticks / tb.denom) * tb.numer + ((ticks % tb.denom) * tb.numer) / tb.denom;
#else
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec;
#endif
}

static void run_plc_cycle_loop(void) {
    const uint64_t cycle_ns = (common_ticktime__ > 0) ? common_ticktime__ : 10000000ULL;
    PlcSharedMemory *shm = plc_shm_header();
    if (!shm) return;

    plc_shm_lock();
    shm->target_cycle_us = (uint32_t)(cycle_ns / 1000ULL);
    plc_shm_unlock();

    uint64_t next_tick_ns = get_monotonic_ns();
    while (1) {
        plc_shm_lock();
        bool running_now = is_running;
        bool paused_now = is_paused;
        thread_ack_paused = paused_now;
        if (paused_now && shm) shm->runtime_state = PLC_SHM_STATE_PAUSED;
        plc_shm_unlock();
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
        int64_t jitter_ns = (scan_start_ns >= next_tick_ns)
            ? (int64_t)(scan_start_ns - next_tick_ns)
            : -(int64_t)(next_tick_ns - scan_start_ns);
        int64_t jitter_us = jitter_ns / 1000LL;
        if (jitter_us > INT32_MAX) jitter_us = INT32_MAX;
        if (jitter_us < INT32_MIN) jitter_us = INT32_MIN;

        plc_shm_lock();
        shm->last_jitter_us = (int32_t)jitter_us;
        if (shm->cmd_flags & 1U) {
            shm->max_scan_us = 0;
            shm->cmd_flags &= ~1U;
        }
        plc_shm_unlock();

        // Generic descriptor-driven I/O/commands. No per-variable C statements here.
        plc_shm_before_cycle();

        __CURRENT_TIME.tv_sec = (long)(scan_start_ns / 1000000000ULL);
        __CURRENT_TIME.tv_nsec = (long)(scan_start_ns % 1000000000ULL);
        config_run__(current_tick++);

        plc_shm_after_cycle();

        uint64_t scan_end_ns = get_monotonic_ns();
        uint64_t elapsed_ns = scan_end_ns - scan_start_ns;
        uint32_t elapsed_us = (uint32_t)(elapsed_ns / 1000ULL);

        plc_shm_lock();
        shm->last_scan_us = elapsed_us;
        if (elapsed_us > shm->max_scan_us) shm->max_scan_us = elapsed_us;
        if (elapsed_ns > cycle_ns) shm->overrun_count++;
        shm->out_seq++;
        plc_shm_unlock();

        next_tick_ns += cycle_ns;
        if (scan_end_ns > next_tick_ns) next_tick_ns = scan_end_ns + cycle_ns;
#ifdef _WIN32
        uint64_t now = get_monotonic_ns();
        if (next_tick_ns > now) {
            DWORD ms = (DWORD)((next_tick_ns - now) / 1000000ULL);
            if (ms > 0) Sleep(ms);
            while (get_monotonic_ns() < next_tick_ns) {}
        }
#elif defined(__APPLE__)
        uint64_t now = get_monotonic_ns();
        if (next_tick_ns > now) {
            uint64_t diff = next_tick_ns - now;
            struct timespec req = {(time_t)(diff / 1000000000ULL), (long)(diff % 1000000000ULL)};
            while (nanosleep(&req, &req) != 0 && errno == EINTR) {}
        }
#else
        struct timespec ts = {(time_t)(next_tick_ns / 1000000000ULL), (long)(next_tick_ns % 1000000000ULL)};
        while (clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, NULL) == EINTR) {}
#endif
    }
}

/* plc_rt_status() bit layout:
 *   1  SCHED_FIFO applied to the scan thread
 *   2  scan-thread stack is mlocked
 *   4  shared-memory mutex has priority inheritance (from plc_shm)
 *   8  this shared library's PT_LOAD / Mach-O segments are mlocked
 *  16  SharedArrayBuffer is mlocked (from plc_shm)
 */
static volatile int rt_flags = 0;

EXPORT int plc_rt_status(void) {
    return rt_flags
        | (plc_shm_priority_inheritance() ? 4 : 0)
        | (plc_shm_is_mlocked() ? 16 : 0);
}

#if defined(__linux__)
static int mlock_phdr_cb(struct dl_phdr_info *info, size_t size, void *data) {
    (void)size;
    uintptr_t my_addr = *(uintptr_t *)data;
    int is_mine = 0;
    for (int i = 0; i < info->dlpi_phnum; i++) {
        if (info->dlpi_phdr[i].p_type != PT_LOAD) continue;
        uintptr_t s = info->dlpi_addr + info->dlpi_phdr[i].p_vaddr;
        uintptr_t e = s + info->dlpi_phdr[i].p_memsz;
        if (my_addr >= s && my_addr < e) { is_mine = 1; break; }
    }
    if (!is_mine) return 0;
    for (int i = 0; i < info->dlpi_phnum; i++) {
        if (info->dlpi_phdr[i].p_type != PT_LOAD) continue;
        uintptr_t s = info->dlpi_addr + info->dlpi_phdr[i].p_vaddr;
        size_t n = info->dlpi_phdr[i].p_memsz;
        (void)mlock((void *)s, n);
    }
    return 1;
}
static int mlock_own_code(void) {
    uintptr_t my_addr = (uintptr_t)&mlock_own_code;
    return dl_iterate_phdr(mlock_phdr_cb, &my_addr) > 0 ? 0 : -1;
}
#elif defined(__APPLE__)
static int mlock_own_code(void) {
    Dl_info info;
    if (!dladdr((void *)&mlock_own_code, &info) || !info.dli_fbase) return -1;
    const struct mach_header_64 *mh = (const struct mach_header_64 *)info.dli_fbase;
    if (mh->magic != MH_MAGIC_64) return -1;

    /* Slide = runtime_base - preferred_base. Find __TEXT segment to get it. */
    intptr_t slide = 0;
    const struct load_command *lc = (const struct load_command *)(mh + 1);
    for (uint32_t i = 0; i < mh->ncmds; i++) {
        if (lc->cmd == LC_SEGMENT_64) {
            const struct segment_command_64 *seg = (const struct segment_command_64 *)lc;
            if (strcmp(seg->segname, "__TEXT") == 0) {
                slide = (intptr_t)info.dli_fbase - (intptr_t)seg->vmaddr;
                break;
            }
        }
        lc = (const struct load_command *)((const char *)lc + lc->cmdsize);
    }

    /* Lock all readable segments (__TEXT, __DATA, __DATA_CONST, ...).
     * Skip __PAGEZERO (initprot == 0). */
    int locked = 0;
    lc = (const struct load_command *)(mh + 1);
    for (uint32_t i = 0; i < mh->ncmds; i++) {
        if (lc->cmd == LC_SEGMENT_64) {
            const struct segment_command_64 *seg = (const struct segment_command_64 *)lc;
            if (seg->vmsize > 0 && (seg->initprot & 1)) {
                void *addr = (void *)((uintptr_t)seg->vmaddr + (uintptr_t)slide);
                if (mlock(addr, (size_t)seg->vmsize) == 0) locked++;
            }
        }
        lc = (const struct load_command *)((const char *)lc + lc->cmdsize);
    }
    return locked > 0 ? 0 : -1;
}
#endif

#if defined(__linux__) || defined(__APPLE__)
static void plc_setup_realtime(void) {
    struct sched_param param;
    memset(&param, 0, sizeof(param));
    param.sched_priority = 80;
    if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &param) == 0) rt_flags |= 1;
    if (mlock_own_code() == 0) rt_flags |= 8;
}
#elif !defined(_WIN32)
static void plc_setup_realtime(void) {}
#endif

#ifdef _WIN32
static DWORD WINAPI thread_entry(LPVOID arg) { (void)arg; run_plc_cycle_loop(); return 0; }
#else
static void *thread_entry(void *arg) {
    (void)arg;
#if defined(__linux__)
    /* mlock our own stack. pthread_getattr_np returns the exact region
     * allocated by pthread_create (respecting pthread_attr_setstacksize). */
    pthread_attr_t sattr;
    void *stack_addr = NULL;
    size_t stack_size = 0;
    if (pthread_getattr_np(pthread_self(), &sattr) == 0) {
        if (pthread_attr_getstack(&sattr, &stack_addr, &stack_size) == 0 &&
            stack_addr && stack_size > 0) {
            if (mlock(stack_addr, stack_size) == 0) rt_flags |= 2;
        }
        pthread_attr_destroy(&sattr);
    }
#elif defined(__APPLE__)
    /* macOS has no pthread_getattr_np. pthread_get_stackaddr_np returns the
     * TOP (highest address) of the stack, size excludes the guard page. */
    void *stack_top = pthread_get_stackaddr_np(pthread_self());
    size_t stack_size = pthread_get_stacksize_np(pthread_self());
    if (stack_top && stack_size > 0) {
        uintptr_t top = (uintptr_t)stack_top;
        uintptr_t base = top - stack_size;
        long pg = sysconf(_SC_PAGESIZE);
        if (pg > 0) {
            base &= ~(uintptr_t)(pg - 1);
            top = (top + (uintptr_t)pg - 1) & ~(uintptr_t)(pg - 1);
        }
        if (top > base && mlock((void *)base, (size_t)(top - base)) == 0) rt_flags |= 2;
    }
#endif
    plc_setup_realtime();
    run_plc_cycle_loop();
    return NULL;
}
#endif

EXPORT void plc_init_only(void *shared_buffer_ptr) {
    plc_shm_attach(shared_buffer_ptr);
    config_init__();
    plc_shm_apply_inputs();
    plc_shm_apply_initial_state();
    plc_shm_apply_online_writes();
    plc_shm_apply_force();
    plc_shm_publish_outputs();
}

EXPORT void plc_start(void *shared_buffer_ptr, unsigned long start_tick) {
    if (!shared_buffer_ptr) return;
    (void)get_monotonic_ns();
    plc_shm_attach(shared_buffer_ptr);
    if (!plc_shm_header()) return; /* refuse to start on an invalid ABI/header */
    plc_shm_lock();
    if (is_running || thread_started) { plc_shm_unlock(); return; }
    is_running = true;
    is_paused = false;
    thread_ack_paused = false;
    PlcSharedMemory *shm = plc_shm_header();
    if (shm) shm->runtime_state = PLC_SHM_STATE_RUNNING;
    plc_shm_unlock();

    current_tick = start_tick;
    plc_init_only(shared_buffer_ptr);
    plc_shm_lock();
    PlcSharedMemory *initialized_shm = plc_shm_header();
    if (initialized_shm) initialized_shm->runtime_state = PLC_SHM_STATE_RUNNING;
    plc_shm_unlock();
#ifdef _WIN32
    plc_thread = CreateThread(NULL, 0, thread_entry, NULL, 0, NULL);
    if (plc_thread) {
        plc_shm_lock(); thread_started = true; plc_shm_unlock();
        SetThreadPriority(plc_thread, THREAD_PRIORITY_HIGHEST);
    } else {
        plc_shm_lock();
        is_running = false;
        PlcSharedMemory *failed_shm = plc_shm_header();
        if (failed_shm) failed_shm->runtime_state = PLC_SHM_STATE_STOPPED;
        plc_shm_unlock();
    }
#else
    {
        pthread_attr_t attr;
        int have_attr = (pthread_attr_init(&attr) == 0);
        if (have_attr) (void)pthread_attr_setstacksize(&attr, PLC_SCAN_STACK_SIZE);
        int created = pthread_create(&plc_thread,
                                     have_attr ? &attr : NULL,
                                     thread_entry, NULL);
        if (have_attr) pthread_attr_destroy(&attr);
        if (created == 0) {
            plc_shm_lock(); thread_started = true; plc_shm_unlock();
        } else {
            plc_shm_lock();
            is_running = false;
            PlcSharedMemory *failed_shm = plc_shm_header();
            if (failed_shm) failed_shm->runtime_state = PLC_SHM_STATE_STOPPED;
            plc_shm_unlock();
        }
    }
#endif
}

EXPORT int plc_pause(void) {
    plc_shm_lock();
    if (!is_running || !thread_started) { plc_shm_unlock(); return 0; }
    if (is_paused && thread_ack_paused) { plc_shm_unlock(); return 1; }
    is_paused = true;
    thread_ack_paused = false;
    plc_shm_unlock();

    uint64_t started = get_monotonic_ns();
    while (get_monotonic_ns() - started < 5000000000ULL) {
        plc_shm_lock();
        bool running_now = is_running;
        bool ack = thread_ack_paused;
        plc_shm_unlock();
        if (!running_now) return 0;
        if (ack) return 1;
#ifdef _WIN32
        Sleep(0);
#else
        sched_yield();
#endif
    }
    plc_shm_lock();
    if (is_running) { is_paused = false; thread_ack_paused = false; }
    plc_shm_unlock();
    return 0;
}

EXPORT void plc_resume(void) {
    plc_shm_lock();
    is_paused = false; thread_ack_paused = false;
    PlcSharedMemory *shm = plc_shm_header();
    if (shm) shm->runtime_state = PLC_SHM_STATE_RUNNING;
    plc_shm_unlock();
}
EXPORT int plc_is_running(void) {
    plc_shm_lock(); int r = (is_running && thread_started) ? 1 : 0; plc_shm_unlock(); return r;
}
EXPORT unsigned long plc_get_tick(void) { return current_tick; }

EXPORT void plc_stop(void) {
    plc_shm_lock();
    if (!is_running) { plc_shm_unlock(); return; }
    is_running = false;
    is_paused = false;
    bool join_thread = thread_started;
    PlcSharedMemory *shm = plc_shm_header();
    if (shm) shm->runtime_state = PLC_SHM_STATE_STOPPED;
    plc_shm_unlock();
#ifdef _WIN32
    if (join_thread && plc_thread) {
        WaitForSingleObject(plc_thread, INFINITE);
        CloseHandle(plc_thread);
        plc_thread = NULL;
    }
#else
    if (join_thread) pthread_join(plc_thread, NULL);
#endif
    plc_shm_lock(); thread_started = false; plc_shm_detach(); plc_shm_unlock();
}
`;

    const shmHeader = `#ifndef SOFTPLC_SHM_H
#define SOFTPLC_SHM_H
#include <stdint.h>
#include <stddef.h>

#ifdef _WIN32
  #define PLC_EXPORT __declspec(dllexport)
#else
  #if defined(__GNUC__)
    #define PLC_EXPORT __attribute__((visibility("default")))
  #else
    #define PLC_EXPORT
  #endif
#endif

#define PLC_SHM_MAGIC 0x534F4654U /* "SOFT" */
#define PLC_SHM_ABI_VERSION 2U
#define PLC_SHM_HEADER_SIZE 64U
#define PLC_NO_OFFSET UINT32_MAX
#define PLC_TYPE_RAW 0U
#define PLC_TYPE_BOOL 1U
#define PLC_TYPE_TIME 2U
#define PLC_SHM_STATE_INITIALIZED 1U
#define PLC_SHM_STATE_RUNNING 2U
#define PLC_SHM_STATE_PAUSED 3U
#define PLC_SHM_STATE_STOPPED 4U

typedef struct {
    uint32_t magic;                 /* 0: PLC_SHM_MAGIC */
    uint32_t abi_version;           /* 4: protocol version */
    uint32_t header_size;           /* 8: bytes reserved for this header */
    uint32_t total_size;            /* 12: complete SharedArrayBuffer size */
    uint32_t descriptor_count;      /* 16: number of PlcVariableDescriptor rows */
    uint32_t generation;            /* 20: compiled PLC generation */
    volatile uint32_t out_seq;      /* 24: completed output snapshot sequence */
    volatile uint32_t in_seq;       /* 28: published input snapshot sequence */
    volatile uint32_t last_scan_us; /* 32 */
    volatile uint32_t max_scan_us;  /* 36 */
    volatile uint32_t overrun_count;/* 40 */
    volatile uint32_t target_cycle_us; /* 44 */
    volatile int32_t last_jitter_us;/* 48 */
    volatile uint32_t cmd_flags;    /* 52: diagnostics/restore commands */
    volatile uint32_t runtime_state;/* 56 */
    uint32_t reserved;              /* 60 */
} PlcSharedMemory;

typedef struct {
    const char *path;
    uint64_t stable_id;
    void *iec_value;
    volatile uint8_t *iec_flags;
    uint32_t type;
    uint32_t value_size;
    uint32_t input_offset;
    uint32_t output_offset;
    uint32_t output_sec_offset;
    uint32_t output_nsec_offset;
    uint32_t restore_offset;
    uint32_t force_offset;
    uint32_t force_value_offset;
    uint32_t write_offset;
    uint32_t write_value_offset;
} PlcVariableDescriptor;

extern PlcVariableDescriptor plc_variable_descriptors[];
extern const uint32_t plc_variable_descriptor_count;
extern const uint32_t plc_shm_required_size;
extern const uint32_t plc_shm_generation;

PLC_EXPORT uint32_t plc_shm_get_abi_version(void);
PLC_EXPORT uint32_t plc_shm_get_header_size(void);
PLC_EXPORT uint32_t plc_shm_get_generation(void);
PLC_EXPORT uint32_t plc_shm_get_descriptor_count(void);
PLC_EXPORT uint32_t plc_shm_get_required_size(void);
PLC_EXPORT int plc_shm_validate(void *shared_buffer_ptr, uint32_t buffer_size);
PLC_EXPORT void plc_shm_lock(void);
PLC_EXPORT void plc_shm_unlock(void);
PLC_EXPORT void plc_shm_attach(void *shared_buffer_ptr);
PLC_EXPORT void plc_shm_detach(void);
PLC_EXPORT PlcSharedMemory *plc_shm_header(void);
PLC_EXPORT void plc_shm_apply_inputs(void);
PLC_EXPORT void plc_shm_apply_initial_state(void);
PLC_EXPORT void plc_shm_apply_online_writes(void);
PLC_EXPORT void plc_shm_apply_force(void);
PLC_EXPORT void plc_shm_publish_outputs(void);
PLC_EXPORT void plc_shm_before_cycle(void);
PLC_EXPORT void plc_shm_after_cycle(void);
PLC_EXPORT int plc_shm_is_mlocked(void);
PLC_EXPORT int plc_shm_priority_inheritance(void);

#endif
`;

    const shmSource = `/* Generic descriptor-driven SharedArrayBuffer exchange. */
#ifndef _GNU_SOURCE
  #define _GNU_SOURCE
#endif
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include "iec_std_lib.h"
#include "plc_shm.h"

#ifdef _WIN32
  #define WIN32_LEAN_AND_MEAN
  #include <windows.h>
  static SRWLOCK shm_mutex = SRWLOCK_INIT;
  #define SHM_LOCK() AcquireSRWLockExclusive(&shm_mutex)
  #define SHM_UNLOCK() ReleaseSRWLockExclusive(&shm_mutex)
#else
  #include <pthread.h>
  #if defined(__linux__) || defined(__APPLE__)
    #include <sys/mman.h>
    #include <unistd.h>
  #endif
  static pthread_mutex_t shm_mutex;
  static pthread_once_t shm_once = PTHREAD_ONCE_INIT;
  static int shm_pi = 0;
  /* Priority inheritance: a preempted Node.js thread holding the lock is
   * boosted while the real-time scan thread waits for it. */
  static void shm_mutex_setup(void) {
      pthread_mutexattr_t attr;
      pthread_mutexattr_init(&attr);
  #ifdef __linux__
      shm_pi = pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT) == 0;
      if (shm_pi && pthread_mutex_init(&shm_mutex, &attr) != 0) shm_pi = 0;
  #endif
      if (!shm_pi) pthread_mutex_init(&shm_mutex, NULL);
      pthread_mutexattr_destroy(&attr);
  }
  #define SHM_LOCK() (pthread_once(&shm_once, shm_mutex_setup), pthread_mutex_lock(&shm_mutex))
  #define SHM_UNLOCK() pthread_mutex_unlock(&shm_mutex)
#endif

int plc_shm_priority_inheritance(void) {
#ifdef _WIN32
    return 0;
#else
    return shm_pi;
#endif
}

static PlcSharedMemory *g_shm = NULL;
static uint32_t g_last_in_seq = 0;
static volatile int g_shm_mlocked = 0;
extern void plc_variables_init(void);

PLC_EXPORT int plc_shm_is_mlocked(void) { return g_shm_mlocked; }

PLC_EXPORT void plc_shm_lock(void) { SHM_LOCK(); }
PLC_EXPORT void plc_shm_unlock(void) { SHM_UNLOCK(); }
PLC_EXPORT uint32_t plc_shm_get_abi_version(void) { return PLC_SHM_ABI_VERSION; }
PLC_EXPORT uint32_t plc_shm_get_header_size(void) { return PLC_SHM_HEADER_SIZE; }
PLC_EXPORT uint32_t plc_shm_get_generation(void) { return plc_shm_generation; }
PLC_EXPORT uint32_t plc_shm_get_descriptor_count(void) { return plc_variable_descriptor_count; }
PLC_EXPORT uint32_t plc_shm_get_required_size(void) { return plc_shm_required_size; }
PLC_EXPORT int plc_shm_validate(void *ptr, uint32_t buffer_size) {
    if (!ptr || buffer_size < PLC_SHM_HEADER_SIZE) return 0;
    const PlcSharedMemory *h = (const PlcSharedMemory *)ptr;
    if (h->magic != PLC_SHM_MAGIC || h->abi_version != PLC_SHM_ABI_VERSION) return 0;
    if (h->header_size != PLC_SHM_HEADER_SIZE || h->total_size != plc_shm_required_size) return 0;
    if (h->total_size > buffer_size || h->descriptor_count != plc_variable_descriptor_count) return 0;
    if (h->generation != plc_shm_generation) return 0;
    return 1;
}
PLC_EXPORT void plc_shm_attach(void *ptr) {
    plc_variables_init();
    g_shm = plc_shm_validate(ptr, plc_shm_required_size) ? (PlcSharedMemory *)ptr : NULL;
    g_last_in_seq = 0;
    g_shm_mlocked = 0;
    if (g_shm) {
        g_shm->runtime_state = PLC_SHM_STATE_INITIALIZED;
#if defined(__linux__) || defined(__APPLE__)
        /* mlock faults SAB pages into RAM and keeps them resident. Align to
         * the OS page size: on macOS mlock(2) requires page-aligned addresses,
         * and Apple Silicon uses 16 KB pages while Intel uses 4 KB. */
        long _pg = sysconf(_SC_PAGESIZE);
        if (_pg > 0) {
            uintptr_t _b = ((uintptr_t)ptr) & ~(uintptr_t)(_pg - 1);
            uintptr_t _e = (((uintptr_t)ptr) + plc_shm_required_size + (uintptr_t)_pg - 1)
                         & ~(uintptr_t)(_pg - 1);
            if (mlock((void *)_b, (size_t)(_e - _b)) == 0) g_shm_mlocked = 1;
        }
#endif
    }
}
PLC_EXPORT void plc_shm_detach(void) {
    if (g_shm) g_shm->runtime_state = PLC_SHM_STATE_STOPPED;
    g_shm = NULL; g_last_in_seq = 0;
}
PLC_EXPORT PlcSharedMemory *plc_shm_header(void) { return g_shm; }

static uint8_t *shm_bytes(void) { return (uint8_t *)g_shm; }
static uint8_t *at_offset(uint32_t offset) {
    return (offset == PLC_NO_OFFSET || !g_shm) ? NULL : shm_bytes() + offset;
}
static bool is_forced(const PlcVariableDescriptor *d) {
    uint8_t *p = at_offset(d->force_offset);
    return p && *p != 0;
}
static void copy_shm_to_iec(const PlcVariableDescriptor *d, uint32_t offset) {
    uint8_t *src = at_offset(offset);
    if (!src || !d->iec_value) return;
    if (d->type == PLC_TYPE_TIME) {
        IEC_TIME *dst = (IEC_TIME *)d->iec_value;
        int64_t sec = 0, nsec = 0;
        memcpy(&sec, at_offset(d->output_sec_offset), sizeof(sec));
        memcpy(&nsec, at_offset(d->output_nsec_offset), sizeof(nsec));
        dst->tv_sec = (long)sec;
        dst->tv_nsec = (long)nsec;
    } else if (d->type == PLC_TYPE_BOOL) {
        *(BOOL *)d->iec_value = (*src != 0) ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE);
    } else {
        memcpy(d->iec_value, src, d->value_size);
    }
}
static void copy_iec_to_shm(const PlcVariableDescriptor *d) {
    if (!d->iec_value) return;
    if (d->type == PLC_TYPE_TIME) {
        const IEC_TIME *src = (const IEC_TIME *)d->iec_value;
        int64_t sec = (int64_t)src->tv_sec;
        int64_t nsec = (int64_t)src->tv_nsec;
        memcpy(at_offset(d->output_sec_offset), &sec, sizeof(sec));
        memcpy(at_offset(d->output_nsec_offset), &nsec, sizeof(nsec));
    } else if (d->type == PLC_TYPE_BOOL) {
        *at_offset(d->output_offset) = (*(const BOOL *)d->iec_value) ? 1U : 0U;
    } else {
        memcpy(at_offset(d->output_offset), d->iec_value, d->value_size);
    }
}
static void set_iec_force_flag(const PlcVariableDescriptor *d, bool active) {
    if (!d->iec_flags) return;
    if (active) *d->iec_flags |= __IEC_FORCE_FLAG;
    else *d->iec_flags &= (uint8_t)~__IEC_FORCE_FLAG;
}

/* Inputs arrive as one-shot commands (see plc_shm_apply_online_writes).
 * Bulk-copying every input slot here would overwrite RETAIN variables and
 * inputs that nobody has written. */
PLC_EXPORT void plc_shm_apply_inputs(void) {
}

PLC_EXPORT void plc_shm_apply_initial_state(void) {
    if (!g_shm) return;
    SHM_LOCK();
    if (g_shm->cmd_flags & 2U) {
        for (uint32_t i = 0; i < plc_variable_descriptor_count; i++) {
            const PlcVariableDescriptor *d = &plc_variable_descriptors[i];
            uint8_t *restore = at_offset(d->restore_offset);
            if (!restore || !*restore) continue;
            copy_shm_to_iec(d, d->output_offset);
            *restore = 0;
        }
        g_shm->cmd_flags &= ~2U;
    }
    SHM_UNLOCK();
}

PLC_EXPORT void plc_shm_apply_online_writes(void) {
    if (!g_shm) return;
    SHM_LOCK();
    for (uint32_t i = 0; i < plc_variable_descriptor_count; i++) {
        const PlcVariableDescriptor *d = &plc_variable_descriptors[i];
        uint8_t *pending = at_offset(d->write_offset);
        if (!pending || !*pending) continue;
        if (!is_forced(d) && !(d->iec_flags && (*d->iec_flags & __IEC_FORCE_FLAG))) {
            copy_shm_to_iec(d, d->write_value_offset);
        }
        *pending = 0;
    }
    SHM_UNLOCK();
}

PLC_EXPORT void plc_shm_apply_force(void) {
    if (!g_shm) return;
    SHM_LOCK();
    for (uint32_t i = 0; i < plc_variable_descriptor_count; i++) {
        const PlcVariableDescriptor *d = &plc_variable_descriptors[i];
        bool active = is_forced(d);
        set_iec_force_flag(d, active);
        if (active) copy_shm_to_iec(d, d->force_value_offset);
    }
    SHM_UNLOCK();
}

PLC_EXPORT void plc_shm_publish_outputs(void) {
    if (!g_shm) return;
    SHM_LOCK();
    for (uint32_t i = 0; i < plc_variable_descriptor_count; i++) {
        const PlcVariableDescriptor *d = &plc_variable_descriptors[i];
        copy_iec_to_shm(d);
    }
    SHM_UNLOCK();
}

PLC_EXPORT void plc_shm_before_cycle(void) {
    plc_shm_apply_inputs();
    plc_shm_apply_online_writes();
    plc_shm_apply_force();
}
PLC_EXPORT void plc_shm_after_cycle(void) {
    plc_shm_apply_force();
    plc_shm_publish_outputs();
}
`;

    const inputByPath = new Map((meta.inputs || []).map(f => [String(f.fullPath || '').toUpperCase(), f]));
    const globalInitLines = [];
    const descriptorRows = (meta.outputs || []).map((field, descriptorIndex) => {
        const input = inputByPath.get(String(field.fullPath || '').toUpperCase());
        const no = 'PLC_NO_OFFSET';
        let valueExpr = 'NULL';
        let flagsExpr = 'NULL';
        if (field.accessKind === 'global') {
            valueExpr = 'NULL';
            globalInitLines.push(`    plc_variable_descriptors[${descriptorIndex}].iec_value = (void *)${field.cExpr};`);
        } else if (field.accessKind === 'global-composite') {
            // __GET_GLOBAL_* is a function call and cannot appear in a static
            // initializer. Bind the real address in plc_variables_init().
            valueExpr = 'NULL';
            flagsExpr = 'NULL';
            const base = `(*${field.cExpr})${field.cMember || ''}`;
            const valueTarget = field.wrappedLeaf ? `(${base}).value` : base;
            globalInitLines.push(`    plc_variable_descriptors[${descriptorIndex}].iec_value = (void *)&(${valueTarget});`);
            if (field.wrappedLeaf) {
                globalInitLines.push(`    plc_variable_descriptors[${descriptorIndex}].iec_flags = (volatile uint8_t *)&((${base}).flags);`);
            }
        } else if (field.accessKind === 'composite') {
            const base = `${field.cRoot}.${field.cVar}.value${field.cMember || ''}`;
            if (field.wrappedLeaf) {
                valueExpr = `(void *)&(${base}.value)`;
                flagsExpr = `(volatile uint8_t *)&(${base}.flags)`;
            } else {
                valueExpr = `(void *)&(${base})`;
            }
        } else {
            valueExpr = `(void *)&(${field.cExpr}.value)`;
            flagsExpr = `(volatile uint8_t *)&(${field.cExpr}.flags)`;
        }
        const stableId = stableDescriptorId(field.fullPath, field.iecType);
        const type = field.isTime ? 'PLC_TYPE_TIME' : (field.isBool ? 'PLC_TYPE_BOOL' : 'PLC_TYPE_RAW');
        const inputOffset = input ? input.offset : null;
        const outSec = field.isTime ? field.offsetSec : null;
        const outNsec = field.isTime ? field.offsetNsec : null;
        const restoreOffset = field.restoreFlagOffset == null ? null : field.restoreFlagOffset;
        const forceOffset = field.forceFlagOffset == null ? null : field.forceFlagOffset;
        const forceValueOffset = field.forceValueOffset == null ? null : field.forceValueOffset;
        const writeOffset = field.writeFlagOffset == null ? null : field.writeFlagOffset;
        const writeValueOffset = field.writeValueOffset == null ? null : field.writeValueOffset;
        const off = v => v == null ? no : String(v);
        return `    { "${String(field.fullPath).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}", UINT64_C(0x${stableId}), ${valueExpr}, ${flagsExpr}, ${type}, ${field.size}U, ${off(inputOffset)}, ${field.offset}U, ${off(outSec)}, ${off(outNsec)}, ${off(restoreOffset)}, ${off(forceOffset)}, ${off(forceValueOffset)}, ${off(writeOffset)}, ${off(writeValueOffset)} }`;
    }).join(',\n');

    const variablesSource = `/* Generated IEC variable descriptor table. */
#include <stdint.h>
#include "plc_shm.h"
#include "iec_std_lib.h"
#include "POUS.h"
#if defined(__has_include)
  #if __has_include("Config0.h")
    #include "Config0.h"
  #else
    #include "${configHeader}"
  #endif
#else
  #include "${configHeader}"
#endif
${externDecls}

PlcVariableDescriptor plc_variable_descriptors[] = {
${descriptorRows}
};
const uint32_t plc_variable_descriptor_count = (uint32_t)(sizeof(plc_variable_descriptors) / sizeof(plc_variable_descriptors[0]));
const uint32_t plc_shm_required_size = ${meta.totalSize}U;
const uint32_t plc_shm_generation = ${Number(options.generation || meta.generation || 1)}U;

void plc_variables_init(void) {
${globalInitLines.join('\n') || '    /* No global IEC variables in this project. */'}
}
`;

    fs.writeFileSync(outputCPath, runtimeCode, 'utf8');
    fs.writeFileSync(path.join(outDir, 'plc_shm.h'), shmHeader, 'utf8');
    fs.writeFileSync(path.join(outDir, 'plc_shm.c'), shmSource, 'utf8');
    fs.writeFileSync(path.join(outDir, 'plc_variables.c'), variablesSource, 'utf8');
    return {
        runtimePath: outputCPath,
        shmHeaderPath: path.join(outDir, 'plc_shm.h'),
        shmSourcePath: path.join(outDir, 'plc_shm.c'),
        variablesSourcePath: path.join(outDir, 'plc_variables.c')
    };
}

/**
 * Convert MatIEC IEC_TIME seconds/nanoseconds to the millisecond string
 * used by the online watch table and fieldbus output bridge.
 * BigInt keeps the conversion exact for long-running timers.
 */
function formatIecTimeMilliseconds(seconds, nanoseconds) {
    const totalNs = seconds * 1000000000n + nanoseconds;
    const negative = totalNs < 0n;
    const absNs = negative ? -totalNs : totalNs;
    const wholeMs = absNs / 1000000n;
    // Keep microsecond precision, trimming insignificant trailing zeroes.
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

    const abiFns = [
        'plc_shm_get_abi_version', 'plc_shm_get_header_size', 'plc_shm_get_generation',
        'plc_shm_get_descriptor_count', 'plc_shm_get_required_size', 'plc_shm_validate'
    ];
    const hasDescriptorAbi = abiFns.every(name => typeof fns[name] === 'function');
    if (!hasDescriptorAbi) {
        throw new Error('Native PLC library exposes an incomplete Shared Memory ABI v2');
    }

    const sab = existingSab || new SharedArrayBuffer(meta.totalSize);
    if (sab.byteLength < meta.totalSize) {
        throw new Error(`SharedArrayBuffer too small: ${sab.byteLength}, required: ${meta.totalSize}`);
    }
    const sharedBuf = Buffer.from(sab);
    const dataView = new DataView(sab);
    const abiVersion = 2;
    const headerSize = 64;
    const generation = Number(meta.generation || 1);
    const descriptorCount = (meta.outputs || []).length;

    const nativeAbiVersion = Number(fns.plc_shm_get_abi_version());
    const nativeHeaderSize = Number(fns.plc_shm_get_header_size());
    const nativeGeneration = Number(fns.plc_shm_get_generation());
    const nativeDescriptorCount = Number(fns.plc_shm_get_descriptor_count());
    const nativeRequiredSize = Number(fns.plc_shm_get_required_size());
    if (nativeAbiVersion !== abiVersion) {
        throw new Error(`PLC Shared Memory ABI version mismatch: native=${nativeAbiVersion}, JS=${abiVersion}`);
    }
    if (nativeHeaderSize !== headerSize) {
        throw new Error(`PLC Shared Memory header mismatch: native=${nativeHeaderSize}, JS=${headerSize}`);
    }
    if (nativeGeneration !== generation) {
        throw new Error(`PLC generation mismatch: native=${nativeGeneration}, JS=${generation}`);
    }
    if (nativeDescriptorCount !== descriptorCount) {
        throw new Error(`PLC descriptor ABI mismatch: native=${nativeDescriptorCount}, JS=${descriptorCount}`);
    }
    if (nativeRequiredSize !== meta.totalSize) {
        throw new Error(`PLC shared-memory layout mismatch: native=${nativeRequiredSize}, JS=${meta.totalSize}`);
    }

    // Initialize only the fixed header. Variable/command slots are deliberately
    // preserved when an identical layout is reused during Online Change.
    dataView.setUint32(0, 0x534F4654, true);
    dataView.setUint32(4, abiVersion, true);
    dataView.setUint32(8, headerSize, true);
    dataView.setUint32(12, meta.totalSize, true);
    dataView.setUint32(16, descriptorCount, true);
    dataView.setUint32(20, generation, true);
    dataView.setUint32(24, 0, true); // out_seq
    dataView.setUint32(28, 0, true); // in_seq
    dataView.setUint32(32, 0, true); // last_scan_us
    dataView.setUint32(36, 0, true); // max_scan_us
    dataView.setUint32(40, 0, true); // overrun_count
    dataView.setUint32(44, 0, true); // target_cycle_us
    dataView.setInt32(48, 0, true);  // last_jitter_us
    dataView.setUint32(52, 0, true); // cmd_flags
    dataView.setUint32(56, 1, true); // runtime_state = initialized
    dataView.setUint32(60, 0, true); // reserved
    if (Number(fns.plc_shm_validate(sharedBuf, sab.byteLength)) !== 1) {
        throw new Error('PLC Shared Memory header validation failed (magic/version/size/generation/descriptors)');
    }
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
            outSeq: dataView.getUint32(24, true),
            inSeq: dataView.getUint32(28, true),
            lastScanUs: dataView.getUint32(32, true),
            maxScanUs: dataView.getUint32(36, true),
            overrunCount: dataView.getUint32(40, true),
            targetCycleUs: dataView.getUint32(44, true),
            lastJitterUs: dataView.getInt32(48, true),
            runtimeState: dataView.getUint32(56, true),
            abiVersion: dataView.getUint32(4, true),
            generation: dataView.getUint32(20, true)
        }));
    }

    // Lookup tables are built once per library generation.
    const inputByName = new Map();
    for (const field of meta.inputs || []) {
        for (const key of [field.name, field.fullPath, field.rawName]) {
            if (key) inputByName.set(String(key).trim().toUpperCase(), field);
        }
    }
    const outputsByName = new Map(); // a short name may match several fields
    for (const field of meta.outputs || []) {
        const keys = new Set([field.name, field.fullPath, field.rawName].filter(Boolean).map(k => String(k).toUpperCase()));
        for (const key of keys) {
            if (!outputsByName.has(key)) outputsByName.set(key, []);
            outputsByName.get(key).push(field);
        }
    }

    // The PLC thread waits on this mutex, so hold it for a memory copy only and
    // decode afterwards. The scratch copy is reused: callers are synchronous.
    const scratch = Buffer.alloc(sab.byteLength);
    const scratchView = new DataView(scratch.buffer, scratch.byteOffset, scratch.byteLength);
    function takeSnapshot() {
        withLock(() => sharedBuf.copy(scratch, 0, 0, meta.totalSize));
        return scratchView;
    }
    // TIME travels as two decimal strings: exact and JSON-safe.
    function decode(view, field) {
        if (field.isTime) {
            return {
                sec: String(view.getBigInt64(field.offsetSec, true)),
                nsec: String(view.getBigInt64(field.offsetNsec, true))
            };
        }
        const raw = view[field.read](field.offset, true);
        return field.isBool ? raw === 1 : raw;
    }

    // Stages one value for plc_shm_apply_initial_state(). Call under the lock.
    function stageRestore(field, value) {
        if (field.isTime) {
            if (!value || value.sec === undefined || value.nsec === undefined) return false;
            dataView.setBigInt64(field.offsetSec, BigInt(value.sec), true);
            dataView.setBigInt64(field.offsetNsec, BigInt(value.nsec), true);
        } else {
            dataView[field.write](field.offset, coerceValue(field, value), true);
        }
        dataView.setUint8(field.restoreFlagOffset, 1);
        dataView.setUint32(52, dataView.getUint32(52, true) | 2, true);
        return true;
    }

    return {
        sab,
        sharedBuf,

        writeInputs(valuesObj) {
            if (!valuesObj || typeof valuesObj !== 'object') return;
            withLock(() => {
                let written = 0;
                for (const [rawKey, rawVal] of Object.entries(valuesObj)) {
                    if (rawVal === undefined) continue;
                    const field = inputByName.get(String(rawKey).trim().toUpperCase());
                    if (!field) continue;
                    const value = coerceValue(field, rawVal);
                    dataView[field.write](field.offset, value, true);
                    // Apply once, only to this variable, through its command slot.
                    const command = byName.get(String(field.fullPath).toUpperCase());
                    if (command && command.writeFlagOffset != null) {
                        dataView[command.write](command.writeValueOffset, value, true);
                        dataView.setUint8(command.writeFlagOffset, 1);
                    }
                    written++;
                }
                // One sequence increment publishes one coherent input snapshot.
                if (written > 0) {
                    const seq = dataView.getUint32(28, true);
                    dataView.setUint32(28, (seq + 2) >>> 0, true);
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

        // Without arguments reads everything; with names only those variables.
        readOutputs(names) {
            let fields = meta.outputs || [];
            if (names !== undefined) {
                const wanted = new Set();
                for (const name of names) {
                    for (const field of outputsByName.get(String(name).toUpperCase()) || []) wanted.add(field);
                }
                fields = Array.from(wanted);
            }
            const result = {};
            if (!fields.length) return result;
            const view = takeSnapshot();
            for (const field of fields) {
                if (field.isTime) {
                    const seconds = view.getBigInt64(field.offsetSec, true);
                    const nanoseconds = view.getBigInt64(field.offsetNsec, true);
                    result[field.name] = formatIecTimeMilliseconds(seconds, nanoseconds);
                } else {
                    result[field.name] = decode(view, field);
                }
            }
            return result;
        },

        readRetainSnapshot() {
            const fields = (meta.outputs || []).filter(f => f.isRetain);
            const result = {};
            if (!fields.length) return result;
            const view = takeSnapshot();
            for (const field of fields) result[field.name] = decode(view, field);
            return result;
        },

        // Snapshot all scalar VAR values represented in meta.outputs.
        // Full IEC paths and exact IEC types are migration identities.
        readStateSnapshot() {
            const view = takeSnapshot();
            const state = {};
            for (const field of meta.outputs || []) {
                state[field.fullPath] = { iecType: field.iecType, value: decode(view, field) };
            }
            return state;
        },

        // Cold start: RETAIN TIME has no command slot, so it is restored like state.
        restoreRetain(saved) {
            const other = { ...saved };
            withLock(() => {
                for (const field of meta.outputs || []) {
                    if (!field.isTime || !field.isRetain || !(field.name in other)) continue;
                    stageRestore(field, other[field.name]);
                    delete other[field.name];
                }
            });
            this.writeInputs(other);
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
                dataView.setUint32(52, dataView.getUint32(52, true) & ~2, true);
                for (const field of meta.outputs || []) {
                    dataView.setUint8(field.restoreFlagOffset, 0);
                    const entry = snapshot[field.fullPath];
                    if (entry && entry.iecType === field.iecType &&
                        entry.value !== undefined && stageRestore(field, entry.value)) {
                        restored++;
                    } else {
                        skipped++;
                    }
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
                lastJitterUs: h.lastJitterUs,
                runtimeState: h.runtimeState,
                abiVersion: h.abiVersion,
                generation: h.generation
            };
        },

        resetDiagnostics() {
            withLock(() => {
                dataView.setUint32(52, dataView.getUint32(52, true) | 1, true);
            });
        }
    };
}

module.exports = { parseVariablesCsv, generateCRuntime, createMemoryBridge };