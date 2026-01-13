/* ============================================================
 * FIELD ENGINE – SINGLE FILE REFERENCE IMPLEMENTATION
 * ============================================================
 *
 * IMPORTANT CONCEPTS
 * ------------------------------------------------------------
 * 1. SCHEMA PATH
 *    Example: shipments[].packages[].items[].shippingCost
 *    - Used ONLY for dependency graph
 *    - NEVER used to read/write runtime data
 *
 * 2. INSTANCE PATH
 *    Example: shipments[0].packages[1].items[2].shippingCost
 *    - Used ONLY at runtime
 *
 * Rule:
 * ❌ schema path MUST NEVER touch data
 * ✅ instance path MUST NOT contain []
 */

/* ============================================================
 * 1. FIELD TYPES
 * ============================================================
 */

type PrimitiveType = 'string' | 'number' | 'boolean'
type FieldType = PrimitiveType | 'object' | 'array'

/* ============================================================
 * 2. RUNTIME HOOK CONTEXT
 * ============================================================
 */

interface HookContext {
  /** full instance path of the current object */
  basePath: string

  /** root data object */
  data: any

  /** error bag */
  errors: Record<string, string[]>

  addError(path: string, message: string): void

  /** safe instance read */
  get(path: string): any

  /** safe instance write */
  set(path: string, value: any): void
}

/* ============================================================
 * 3. HOOK TYPES
 * ============================================================
 */

type ValidateHook<T = any> = (value: T, ctx: HookContext) => void
type ComputeHook<T = any> = (ctx: HookContext) => T

/* ============================================================
 * 4. BASE FIELD
 * ============================================================
 */

interface BaseField<T = any> {
  name: string
  version: number
  type: FieldType

  required?: boolean
  computed?: boolean

  /** SCHEMA PATH dependencies */
  dependsOn?: string[]

  validate?: ValidateHook<T>
  compute?: ComputeHook<T>
}

/* ============================================================
 * 5. FIELD DEFINITIONS
 * ============================================================
 */

interface StringField extends BaseField<string> {
  type: 'string'
}

interface NumberField extends BaseField<number> {
  type: 'number'
}

interface ObjectField extends BaseField<object> {
  type: 'object'
  fields: Record<string, FieldDefinition>
}

interface ArrayField extends BaseField<any[]> {
  type: 'array'
  item: ObjectField
}

type FieldDefinition =
  | StringField
  | NumberField
  | ObjectField
  | ArrayField

/* ============================================================
 * 6. ENTITY SCHEMA
 * ============================================================
 */

interface EntitySchema {
  name: string
  version: number
  fields: Record<string, FieldDefinition>
}

/* ============================================================
 * 7. PATH UTILITIES (SAFE)
 * ============================================================
 */

function assertInstancePath(path: string) {
  if (path.includes('[]')) {
    throw new Error(
      `Schema path "${path}" cannot be used at runtime`
    )
  }
}

/**
 * ============================================================
 * normalize
 * ============================================================
 *
 * PURPOSE
 * -------
 * Convert an instance path string into a form
 * that is easy to traverse with plain JS objects.
 *
 * Converts:
 *   items[2].price
 * into:
 *   ['items', '2', 'price']
 *
 * IMPORTANT
 * ---------
 * - This function assumes the path is ALREADY an instance path
 * - It does NOT support schema paths ([])
 *
 * EXAMPLES
 * --------
 * normalize('shipments[0].packages[1].items[2].weight')
 * → ['shipments', '0', 'packages', '1', 'items', '2', 'weight']
 */

function normalize(path: string) {
  return path.replace(/\[(\d+)\]/g, '.$1').split('.')
}

/**
 * ============================================================
 * getValue
 * ============================================================
 *
 * PURPOSE
 * -------
 * Safely read a value from runtime data using an INSTANCE PATH.
 *
 * DESIGN RULE
 * -----------
 * ❗ getValue MUST NEVER accept schema paths
 *
 * This function:
 *   - enforces instance-only access
 *   - supports deep objects + arrays
 *   - fails gracefully if a segment is missing
 *
 * EXAMPLES
 * --------
 *
 * const data = {
 *   shipments: [
 *     { packages: [{ items: [{ weight: 2 }] }] }
 *   ]
 * }
 *
 * getValue(data, 'shipments[0].packages[0].items[0].weight')
 * → 2
 *
 * getValue(data, 'shipments[0].packages[9].items[0].weight')
 * → undefined
 *
 * ❌ INVALID
 * getValue(data, 'shipments[].packages[].items[].weight')
 * → throws error (schema path)
 */
function getValue(obj: any, path: string) {
  assertInstancePath(path)
  return normalize(path).reduce((o, k) => o?.[k], obj)
}

/**
 * ============================================================
 * setValue
 * ============================================================
 *
 * PURPOSE
 * -------
 * Safely write a value into runtime data using an INSTANCE PATH.
 *
 * DESIGN RULE
 * -----------
 * ❗ setValue MUST NEVER accept schema paths
 *
 * BEHAVIOR
 * --------
 * - Intermediate objects are created automatically
 * - Arrays must already exist (indices must be valid)
 *
 * EXAMPLES
 * --------
 *
 * const data = {}
 *
 * setValue(data, 'a.b.c', 10)
 *
 * Result:
 * {
 *   a: {
 *     b: {
 *       c: 10
 *     }
 *   }
 * }
 *
 * -----------------------------------------
 *
 * const data = {
 *   shipments: [{ packages: [{}] }]
 * }
 *
 * setValue(
 *   data,
 *   'shipments[0].packages[0].totalWeight',
 *   5
 * )
 *
 * Result:
 * {
 *   shipments: [
 *     {
 *       packages: [
 *         { totalWeight: 5 }
 *       ]
 *     }
 *   ]
 * }
 *
 * ❌ INVALID
 * setValue(data, 'items[].totalWeight', 5)
 * → throws error (schema path)
 */
function setValue(obj: any, path: string, value: any) {
  assertInstancePath(path)

  const parts = normalize(path)
  const last = parts.pop()!

  const target = parts.reduce((o, k) => {
    if (o[k] == null) o[k] = {}
    return o[k]
  }, obj)

  target[last] = value
}

/**
 * Replace every [] in schemaPath with indices from instanceBase
 *
 * Example:
 * schemaPath:  shipments[].packages[].items[].shippingCost
 * instanceBase: shipments[0].packages[1].items[2]
 *
 * result:
 * shipments[0].packages[1].items[2].shippingCost
 */
function alignSchemaPath(
  schemaPath: string,
  instanceBase: string
): string {
  const indices = instanceBase.match(/\[\d+\]/g) || []
  let i = 0
  return schemaPath.replace(/\[\]/g, () => indices[i++]!)
}

/* ============================================================
 * 8. FLATTEN SCHEMA (FULL PATH IDENTITY)
 * ============================================================
 *
 * Converts nested fields into a flat map:
 * key = schemaPath
 *
 * Example key:
 * shipments[].packages[].items[].shippingCost
 */

function flattenFields(
  fields: Record<string, FieldDefinition>,
  base = ''
): Record<string, FieldDefinition> {
  const out: Record<string, FieldDefinition> = {}

  for (const f of Object.values(fields)) {
    const path = base ? `${base}.${f.name}` : f.name
    out[path] = f

    if (f.type === 'object') {
      Object.assign(out, flattenFields(f.fields, path))
    }

    if (f.type === 'array') {
      Object.assign(
        out,
        flattenFields(f.item.fields, `${path}[]`)
      )
    }
  }

  return out
}

/* ============================================================
 * 9. TOPOLOGICAL SORT (SCHEMA GRAPH)
 * ============================================================
 *
 * PURPOSE:
 * --------
 * Determine compute order for computed fields
 *
 * IMPORTANT:
 * ----------
 * - Graph keys are FULL SCHEMA PATHS
 * - NOT field names
 *
 * Example:
 * shipments[].packages[].items[].totalWeight
 * depends on
 * shipments[].packages[].items[].weight
 */

function topologicalSort(
  flat: Record<string, FieldDefinition>
): string[] {
  const visited = new Set<string>()
  const visiting = new Set<string>()
  const result: string[] = []

  function visit(path: string) {
    if (visited.has(path)) return
    if (visiting.has(path)) {
      throw new Error(`Circular dependency at ${path}`)
    }

    visiting.add(path)

    const field = flat[path]
    if (field?.dependsOn) {
      for (const dep of field.dependsOn) {
        visit(dep)
      }
    }

    visiting.delete(path)
    visited.add(path)

    if (field?.computed) {
      result.push(path)
    }
  }

  Object.keys(flat).forEach(visit)
  return result
}

/* ============================================================
 * 10. EXECUTION ENGINE (INSTANCE-SCOPED)
 * ============================================================
 */

function runEntity(schema: EntitySchema, data: any) {
  const flat = flattenFields(schema.fields)
  const computeOrder = topologicalSort(flat)

  const ctxBase: Omit<HookContext, 'basePath'> = {
    data,
    errors: {},
    addError(path, msg) {
      this.errors[path] ??= []
      this.errors[path].push(msg)
    },
    get(path) {
      return getValue(this.data, path)
    },
    set(path, value) {
      setValue(this.data, path, value)
    }
  }

  /**
   * Walk instance data and compute only the
   * CURRENT OBJECT when inside arrays
   */
  function walk(schemaPath: string, instancePath: string) {
    for (const computePath of computeOrder) {
      if (!computePath.startsWith(schemaPath)) continue

      const field = flat[computePath]
      if (!field.compute) continue

      const aligned = alignSchemaPath(
        computePath,
        instancePath
      )

      const ctx: HookContext = {
        ...ctxBase,
        basePath: instancePath
      }

      const value = field.compute(ctx)
      ctx.set(aligned, value)
    }
  }

  /** recursive traversal */
  function traverse(
    fields: Record<string, FieldDefinition>,
    instancePath: string
  ) {
    for (const f of Object.values(fields)) {
      const path = instancePath
        ? `${instancePath}.${f.name}`
        : f.name

      if (f.type === 'array') {
        const arr = getValue(data, path) || []
        arr.forEach((_: any, i: number) => {
          traverse(f.item.fields, `${path}[${i}]`)
        })
      }

      if (f.type === 'object') {
        traverse(f.fields, path)
      }
    }

    walk('', instancePath)
  }

  traverse(schema.fields, '')
  return ctxBase.errors
}

const OrderSchema: EntitySchema = {
  name: 'Order',
  version: 1,
  fields: {
    shipments: {
      name: 'shipments',
      version: 1,
      type: 'array',
      item: {
        name: 'shipment',
        version: 1,
        type: 'object',
        fields: {
          distanceKm: {
            name: 'distanceKm',
            version: 1,
            type: 'number'
          },

          packages: {
            name: 'packages',
            version: 1,
            type: 'array',
            item: {
              name: 'package',
              version: 1,
              type: 'object',
              fields: {
                packageType: {
                  name: 'packageType',
                  version: 1,
                  type: 'string'
                },

                totalWeight: {
                  name: 'totalWeight',
                  version: 1,
                  type: 'number',
                  computed: true,
                  dependsOn: [
                    'shipments[].packages[].items[].weight'
                  ],
                  compute(ctx) {
                    const items =
                      ctx.get(`${ctx.basePath}.items`) || []
                    return items.reduce(
                      (s: number, i: any) => s + i.weight,
                      0
                    )
                  }
                },

                packageFee: {
                  name: 'packageFee',
                  version: 1,
                  type: 'number',
                  computed: true,
                  dependsOn: [
                    'shipments[].packages[].totalWeight',
                    'shipments[].packages[].packageType'
                  ],
                  compute(ctx) {
                    const w = ctx.get(
                      `${ctx.basePath}.totalWeight`
                    )
                    const type = ctx.get(
                      `${ctx.basePath}.packageType`
                    )

                    return type === 'EXPRESS'
                      ? w * 5
                      : w * 2
                  }
                },

                items: {
                  name: 'items',
                  version: 1,
                  type: 'array',
                  item: {
                    name: 'item',
                    version: 1,
                    type: 'object',
                    fields: {
                      weight: {
                        name: 'weight',
                        version: 1,
                        type: 'number'
                      },

                      shippingCost: {
                        name: 'shippingCost',
                        version: 1,
                        type: 'number',
                        computed: true,

                        /** 👇 CHILD DEPENDS ON PARENT */
                        dependsOn: [
                          'shipments[].distanceKm',
                          'shipments[].packages[].packageType',
                          'shipments[].packages[].items[].weight'
                        ],

                        compute(ctx) {
                          const w = ctx.get(
                            `${ctx.basePath}.weight`
                          )

                          const pkgType = ctx.get(
                            ctx.basePath.replace(
                              /\.items\[\d+\].*/,
                              '.packageType'
                            )
                          )

                          const distance = ctx.get(
                            ctx.basePath.replace(
                              /\.packages\[\d+\].*/,
                              '.distanceKm'
                            )
                          )

                          const rate =
                            pkgType === 'EXPRESS' ? 1.5 : 1

                          return w * distance * rate
                        }
                      }
                    }
                  }
                }
              }
            }
          },

          shipmentCost: {
            name: 'shipmentCost',
            version: 1,
            type: 'number',
            computed: true,
            dependsOn: [
              'shipments[].packages[].packageFee',
              'shipments[].distanceKm'
            ],
            compute(ctx) {
              const packages =
                ctx.get(`${ctx.basePath}.packages`) || []

              return packages.reduce(
                (s: number, p: any) => s + p.packageFee,
                0
              )
            }
          }
        }
      }
    }
  }
}

const orderData = {
  shipments: [
    {
      distanceKm: 100,
      packages: [
        {
          packageType: 'EXPRESS',
          items: [
            { weight: 2 },
            { weight: 3 }
          ]
        },
        {
          packageType: 'NORMAL',
          items: [
            { weight: 1 }
          ]
        }
      ]
    }
  ]
}


/* ============================================================
 * 13. RUN
 * ============================================================
 */

const errors = runEntity(OrderSchema, orderData)

console.log(JSON.stringify(orderData, null, 2))
console.log('Errors:', errors)
