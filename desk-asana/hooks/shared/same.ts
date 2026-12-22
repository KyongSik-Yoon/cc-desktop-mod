// 순수 데이터 두 값이 같은지. atom 은 읽을 때마다 복사본이라 === 로는 바뀌었는지 알 수 없다.
// JSON 으로 바꿔 견주지 않는다: 큰 diff 글을 휠 한 칸마다 다시 쓰게 되는데, 글끼리의 === 는 거의 공짜다.
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameValue(item, b[index]))
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>]
  const keys = Object.keys(x)
  return keys.length === Object.keys(y).length && keys.every(key => key in y && sameValue(x[key], y[key]))
}
