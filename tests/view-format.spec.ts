import { expect, it } from 'vitest'
import { prettyJson } from '../src/client/view.ts'

it('indents a JSON body so a nested response stays readable', () => {
  const body = '{"code":"OK","data":{"id":"env_1","services":["a"]}}'
  expect(prettyJson(body)).toBe([
    '{',
    '  "code": "OK",',
    '  "data": {',
    '    "id": "env_1",',
    '    "services": [',
    '      "a"',
    '    ]',
    '  }',
    '}',
  ].join('\n'))
})

it('leaves a body that is not JSON exactly as recorded', () => {
  expect(prettyJson('<html>502 Bad Gateway</html>')).toBe('<html>502 Bad Gateway</html>')
})

it('leaves a truncated JSON body as recorded instead of guessing', () => {
  const truncated = '{"code":"OK","data":{"id":"env_1"'
  expect(prettyJson(truncated)).toBe(truncated)
})
