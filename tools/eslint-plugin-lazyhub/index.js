'use strict'
// Local ESLint 8 rules that mark JSX usage as variable use, so `no-unused-vars` does not flag
// imported components or React. Replaces eslint-plugin-react to avoid its dependency tree (#713).

/**
 * @param {object} nameNode a JSXOpeningElement name
 * @returns {{ name: string, member: boolean } | null} the root identifier of the tag name
 */
function rootName(nameNode) {
  let node = nameNode
  while (node.type === 'JSXMemberExpression') node = node.object
  return node.type === 'JSXIdentifier' ? { name: node.name, member: node !== nameNode } : null
}

module.exports = {
  rules: {
    'jsx-uses-vars': {
      meta: { type: 'problem', schema: [], docs: { description: 'mark components used in JSX as used' } },
      create(context) {
        return {
          JSXOpeningElement(node) {
            const root = rootName(node.name)
            if (root && (root.member || /^[A-Z]/.test(root.name))) context.markVariableAsUsed(root.name)
          },
        }
      },
    },
    'jsx-uses-react': {
      meta: { type: 'problem', schema: [], docs: { description: 'mark React as used when JSX is present' } },
      create(context) {
        const mark = () => context.markVariableAsUsed('React')
        return { JSXOpeningElement: mark, JSXOpeningFragment: mark }
      },
    },
  },
}
