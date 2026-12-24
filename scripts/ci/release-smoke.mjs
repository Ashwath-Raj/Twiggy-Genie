import assert from 'node:assert/strict'
const base = process.env.BASE_URL
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
async function post(path, data, token) {
  const response = await fetch(base + '/api/' + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(15000),
  })
  assert.equal(response.status, 200, path)
  return response.json()
}
const { token } = await post('eval/token', {
  city: 'Bengaluru',
  diet: 'veg',
  allergens: [],
  budget: 1200,
})
const { dishes } = await post('restaurants/search', { limit: 1 }, token)
assert.equal(dishes.length, 1)
await post('cart/items', { dish_id: dishes[0].id }, token)
const { confirmation_id } = await post('orders/preview', {}, token)
const receipt = await post('orders', { confirmation_id }, token)
assert.equal((await post('orders/recover', { confirmation_id }, token)).order_id, receipt.order_id)
assert.match(await (await fetch(base)).text(), /Twiggy Genie/)
console.log(
  'Clean Compose package: storefront, authenticated checkout and persisted receipt passed.',
)
