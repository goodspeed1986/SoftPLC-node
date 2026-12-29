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
    TIME: { cType: 'IEC_TIME', size: 16, align: 8, bridgeType: 'time', isTime: true },
};

function splitInstanceAndField(iecPath) {
    const parts = iecPath.split('.');
    if (parts.length === 2) {
        return { instVar: '', fieldPath: `${parts[0]}__${parts[1]}` };
    }
    if (parts.length >= 4) {
        const res = parts[1];
        const inst = parts[2];
        const fieldPath = parts.slice(3).join('.');
        return { instVar: `${res}__${inst}`, fieldPath };
    }
    return { instVar: '', fieldPath: iecPath.replace(/\./g, '__') };
}

function toCVariableExpr(iecPath) {
    const { instVar, fieldPath } = splitInstanceAndField(iecPath);
    return instVar ? `${instVar}.${fieldPath}` : fieldPath;
}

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
    const { instVar, fieldPath } = splitInstanceAndField(variable.fullPath || variable.cExpr);
    const prefix = instVar ? `${instVar}.` : '';
    return `__SET_VAR(${prefix},${fieldPath},,${valueExpr});`;
}

function stableDescriptorId(fullPath, iecType) {
    const input = `${String(fullPath || '').trim().toUpperCase()}|${String(iecType || '').trim().toUpperCase()}`;
    let hash = 0xcbf29ce484222325n;
    for (let i = 0; i < input.length; i++) {
        hash ^= BigInt(input.charCodeAt(i));
        hash = BigInt.asUintN(64, hash * 0x100000001b3n);
    }
    return hash.toString(16).padStart(16, '0');
}

/**
 * Compute the shared-memory layout for the N-API runtime.
 *
 *   [header 128][output image][input image][force table][cmd ring][pad]
 *
 * All offsets are byte offsets from the start of the shared buffer.
 * Header size and magic must match native/plc_shm_internal.h.
 */
function computeLayout(outputs) {
    const HEADER_SIZE = 128;

    // 1. Output image: every descriptor has a slot, aligned by its natural align.
    let off = HEADER_SIZE;
    const outputImageStart = off;
    for (const f of outputs) {
        const pad = (f.align - (off % f.align)) % f.align;
        off += pad;
        f.output_offset = off;
        if (f.isTime) {
            f.output_sec_offset = off;
            f.output_nsec_offset = off + 8;
        } else {
            f.output_sec_offset = null;
            f.output_nsec_offset = null;
        }
        off += f.size;
    }
    const outputImageEnd = off;
    const outputImageSize = outputImageEnd - outputImageStart;

    // 2. Input image: only fields that Node is allowed to write (IN / IN_OUT / RETAIN),
    // and never TIME (TIME is read-only diagnostic, no command slot).
    let cur = outputImageEnd;
    const inputImageStart = cur;
    for (const f of outputs) {
        const canInput = !f.isTime &&
            (f.varClass === 'IN' || f.varClass === 'IN_OUT' || f.isRetain);
        if (!canInput) { f.input_offset = null; continue; }
        const pad = (f.align - (cur % f.align)) % f.align;
        cur += pad;
        f.input_offset = cur;
        cur += f.size;
    }
    const inputImageEnd = cur;
    const inputImageSize = inputImageEnd - inputImageStart;

    // 3. Force table: one 32-byte entry per descriptor (1:1, index == descriptor index).
    off = (inputImageEnd + 7) & ~7;
    const forceTableOffset = off;
    const forceTableEntrySize = 32;
    off += outputs.length * forceTableEntrySize;

    // 4. Command ring: 32-byte header + capacity * 32-byte entries.
    off = (off + 7) & ~7;
    const cmdRingOffset = off;
    // Room for restoring or writing every variable at least twice between scans.
    const cmdRingCapacity = Math.max(1024, outputs.length * 2);
    const cmdRingEntrySize = 32;
    off += 32 + cmdRingCapacity * cmdRingEntrySize;

    // 5. Round the total size up to a 64-byte boundary.
    const totalSize = Math.ceil(off / 64) * 64;

    return {
        headerSize: HEADER_SIZE,
        outputImageStart,
        outputImageSize,
        inputImageStart,
        inputImageSize,
        forceTableOffset,
        forceTableEntrySize,
        cmdRingOffset,
        cmdRingCapacity,
        cmdRingEntrySize,
        totalSize
    };
}

function parseVariablesCsv(csvPath, retainVarNames = new Set(), variableDeclarations = [], structuredTypes = {}, previousMeta = null) {
    const content = fs.readFileSync(csvPath, 'utf-8');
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
        while (typeName && pathIndex < relParts.length) {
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
        pouInstanceTypeByPath.set(normalizedPath, normalizedType);
        if (!pouInstancesByType.has(normalizedType)) pouInstancesByType.set(normalizedType, new Set());
        pouInstancesByType.get(normalizedType).add(normalizedPath);
    };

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
        if (/^\d+$/.test(trimmed)) continue;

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

        if (ownerType && isMatIECArrayStoragePath(ownerType, relParts)) continue;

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

        let varClass = 'VAR';
        let direction = 'internal';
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

        outputs.push(item);
    }

    const existingPaths = new Set(outputs.map(x => String(x.fullPath || '').toUpperCase()));
    const instancesByPou = new Map();
    for (const [typeName, paths] of pouInstancesByType.entries()) {
        instancesByPou.set(typeName, Array.from(paths));
    }

    const maxLeaves = 4096;
    let generatedLeaves = 0;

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
                const outputIndex = outputs.findIndex(x =>
                    String(x.fullPath || '').toUpperCase() === normalizedPath
                );
                if (outputIndex >= 0) outputs.splice(outputIndex, 1);
                outputs.push(item);
                existingPaths.add(normalizedPath);
            }
        }
    }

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
            const item = {
                name: globalName, rawName: globalName, fullPath,
                cExpr: `__GET_GLOBAL_${globalName}()`, accessKind: 'global', globalName,
                iecType, varClass: 'GLOBAL', direction, declarationKind: 'VAR_GLOBAL',
                scopeKind: 'global', ownerType: declaration.configurationName || null,
                isPhysicalIoCandidate: true, location, isRetain, ...typeInfo
            };
            globalVariables.push(item);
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
            const leafName = leaf.fullPath.split('.').pop() || globalName;
            const item = {
                name: leaf.fullPath.slice(fullPath.length + (leaf.fullPath === fullPath ? 0 : 1)),
                rawName: leafName, fullPath: leaf.fullPath.toUpperCase(),
                cExpr: `__GET_GLOBAL_${globalName}()`,
                cMember: leaf.cMember || '', wrappedLeaf: !!leaf.wrappedLeaf,
                accessKind: 'global-composite', globalName, iecType: leaf.iecType,
                varClass: 'GLOBAL', direction, declarationKind: 'VAR_GLOBAL',
                scopeKind: 'global', ownerType: declaration.configurationName || null,
                isPhysicalIoCandidate: true, location, isRetain, ...leafTypeInfo
            };
            globalVariables.push(item);
            outputs.push(item);
        }
    }

    // Keep descriptor order stable across Online Change.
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

    // Compute layout AFTER order is final.
    const layout = computeLayout(outputs);

    // Input descriptors that can be written from Node: mirror into inputs[]
    // (used by legacy callers; N-API runtime reads input_offset from outputs directly).
    for (const f of outputs) {
        if (f.input_offset == null) continue;
        inputs.push({
            ...f,
            cField: `var_in_${fieldCounter++}`
        });
    }

    const signature = JSON.stringify({
        layout,
        inputs: inputs.map(i => [i.name, i.iecType, i.input_offset]),
        outputs: outputs.map(o => [
            o.name, o.fullPath, o.iecType,
            o.output_offset,
            o.output_sec_offset ?? null,
            o.output_nsec_offset ?? null,
            o.input_offset ?? null
        ])
    });

    return {
        inputs,
        outputs,
        allVars: outputs,
        globalVariables,
        unsupportedCompositeDeclarations,
        variableRegistry: outputs.map(({
            name, rawName, fullPath, iecType, varClass, direction,
            declarationKind, scopeKind, ownerType, isPhysicalIoCandidate,
            isRetain, location, accessKind, globalName, isTime
        }, descriptorIndex) => ({
            name, rawName, fullPath, iecType, varClass, direction, declarationKind,
            scopeKind, ownerType, isPhysicalIoCandidate, isRetain, location,
            accessKind: accessKind || 'pou', globalName: globalName || null,
            descriptorIndex,
            descriptorId: stableDescriptorId(fullPath, iecType),
            isTime: !!isTime,
            displayUnit: isTime ? 'ms' : null,
            readOnly: !!isTime
        })),
        externStructs,
        layout,
        totalSize: layout.totalSize,
        signature
    };
}

// Must match PLC_KIND_* in native/plc_abi.h.
function valueKind(iecType) {
    const type = String(iecType || '').toUpperCase();
    if (type === 'REAL' || type === 'LREAL') return 2;
    return ['USINT', 'UINT', 'UDINT', 'ULINT', 'BYTE', 'WORD', 'DWORD'].includes(type) ? 1 : 0;
}

function generateCRuntime(meta, outputCPath, options = {}) {
    const outDir = path.dirname(outputCPath);
    const configHeader = options.configHeader || 'STD_CONF.h';
    const externDecls = Array.from(meta.externStructs.entries())
        .map(([instName, typeName]) => `extern ${typeName} ${instName};`)
        .join('\n');

    const layout = meta.layout;

    const descriptorRows = (meta.outputs || []).map((field) => {
        const stableId = stableDescriptorId(field.fullPath, field.iecType);

        let valueExpr = 'NULL';
        let flagsExpr = 'NULL';
        if (field.accessKind === 'global') {
            valueExpr = 'NULL';
        } else if (field.accessKind === 'global-composite') {
            valueExpr = 'NULL';
            flagsExpr = 'NULL';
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

        const type = field.isTime ? 'PLC_TYPE_TIME'
            : (field.isBool ? 'PLC_TYPE_BOOL' : 'PLC_TYPE_RAW');
        const inOff = field.input_offset == null ? 'PLC_NO_OFFSET' : String(field.input_offset);
        const secOff = field.isTime ? String(field.output_sec_offset) : 'PLC_NO_OFFSET';
        const nsecOff = field.isTime ? String(field.output_nsec_offset) : 'PLC_NO_OFFSET';

        const escapedPath = String(field.fullPath).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

        return `    { "${escapedPath}", UINT64_C(0x${stableId}), ${valueExpr}, ${flagsExpr}, ${type}, ${field.size}U, ${field.output_offset}U, ${secOff}, ${nsecOff}, ${inOff}, ${valueKind(field.iecType)}U, 0U }`;
    }).join(',\n');

    const globalInitLines = [];
    (meta.outputs || []).forEach((field, descriptorIndex) => {
        if (field.accessKind === 'global') {
            globalInitLines.push(
                `    plc_variable_descriptors[${descriptorIndex}].iec_value = (void *)${field.cExpr};`
            );
        } else if (field.accessKind === 'global-composite') {
            const base = `(*${field.cExpr})${field.cMember || ''}`;
            const valueTarget = field.wrappedLeaf ? `(${base}).value` : base;
            globalInitLines.push(
                `    plc_variable_descriptors[${descriptorIndex}].iec_value = (void *)&(${valueTarget});`
            );
            if (field.wrappedLeaf) {
                globalInitLines.push(
                    `    plc_variable_descriptors[${descriptorIndex}].iec_flags = (volatile uint8_t *)&((${base}).flags);`
                );
            }
        }
    });

    const variablesSource = `/* Generated IEC variable descriptor table for the N-API runtime. */
#include <stdint.h>
#include "plc_abi.h"

#if defined(_WIN32)
  #define IEC_EXPORT __declspec(dllexport)
#elif defined(__GNUC__) && !defined(__TINYC__)
  #define IEC_EXPORT __attribute__((visibility("default")))
#else
  #define IEC_EXPORT
#endif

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

IEC_EXPORT PlcVariableDescriptor plc_variable_descriptors[] = {
${descriptorRows}
};

IEC_EXPORT const uint32_t plc_variable_descriptor_count =
    (uint32_t)(sizeof(plc_variable_descriptors) / sizeof(plc_variable_descriptors[0]));
IEC_EXPORT const uint32_t plc_shm_required_size    = ${layout.totalSize}U;
IEC_EXPORT const uint32_t plc_shm_generation       = ${Number(options.generation || meta.generation || 1)}U;
IEC_EXPORT const uint32_t plc_force_table_offset   = ${layout.forceTableOffset}U;
IEC_EXPORT const uint32_t plc_cmd_ring_offset      = ${layout.cmdRingOffset}U;
IEC_EXPORT const uint32_t plc_cmd_ring_capacity    = ${layout.cmdRingCapacity}U;

IEC_EXPORT void plc_variables_init(void) {
${globalInitLines.join('\n') || '    /* No global IEC variables in this project. */'}
}
`;

    const variablesSourcePath = path.join(outDir, 'plc_variables.c');
    fs.writeFileSync(variablesSourcePath, variablesSource, 'utf8');

    return { variablesSourcePath };
}

module.exports = { parseVariablesCsv, generateCRuntime };