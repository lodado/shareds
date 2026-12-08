const SKIPPED_KEYS = new Set(['parent', 'loc', 'range', 'start', 'end'])
const COUNTED = new Set(['LogicalExpression', 'ChainExpression'])
// A callback in the condition (`items.some((item) => item.a || item.b)`) is an expression of its
// own, read where it is written: its operators are not the ternary's.
const OWN_EXPRESSION = new Set(['ArrowFunctionExpression', 'FunctionExpression'])
// One operator or one optional chain (`a && b ? x : y`, `user?.name ? x : y`) reads at a glance.
const LIMIT = 2

/** Counts the logical operators and optional chains in an expression subtree, callbacks left out. */
function operatorCount(node) {
  if (node === null || typeof node !== 'object') {
    return 0
  }

  if (Array.isArray(node)) {
    return node.reduce((sum, item) => sum + operatorCount(item), 0)
  }

  if (typeof node.type !== 'string' || OWN_EXPRESSION.has(node.type)) {
    return 0
  }

  return Object.keys(node)
    .filter((key) => !SKIPPED_KEYS.has(key))
    .reduce((sum, key) => sum + operatorCount(node[key]), COUNTED.has(node.type) ? 1 : 0)
}

module.exports = {
  meta: {
    type: 'suggestion',
    docs: {
      // Nesting is core `no-nested-ternary`'s job (the base preset turns it on); reporting it here
      // too would report one defect twice.
      description:
        'disallow ternaries whose condition combines two or more logical operators or optional chains - name the condition, or extract a pure function with early returns or a lookup object',
      category: 'Best Practices',
      recommended: 'error',
    },
    schema: [],
    messages: {
      complexTest:
        'Ternary condition combines {{count}} logical operators or optional chains. Name the condition in a variable, or extract a pure function with early returns or a lookup object.',
    },
  },
  create(context) {
    return {
      ConditionalExpression(node) {
        const count = operatorCount(node.test)

        if (count >= LIMIT) {
          context.report({ node, messageId: 'complexTest', data: { count } })
        }
      },
    }
  },
}
