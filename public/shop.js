const MAX_QUANTITY = 20;
const content = document.getElementById('content');
const message = document.getElementById('message');

const money = (cents) => `$${(cents / 100).toFixed(2)}`;

// Cart and order history live in the browser, so any instance can serve any request.
function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));

const getCart = () => load('cart', {}); // { productId: quantity }

function setQuantity(id, quantity) {
  const cart = getCart();
  if (quantity > 0) cart[id] = Math.min(quantity, MAX_QUANTITY);
  else delete cart[id];
  save('cart', cart);
  showCartCount();
}

function showCartCount() {
  const count = Object.values(getCart()).reduce((sum, quantity) => sum + quantity, 0);
  document.getElementById('cart-count').textContent = count;
}

// Builds elements with textContent, so customer input is never parsed as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function picture(id) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `/products.svg#${id}`);
  svg.append(use);
  return svg;
}

async function api(url, options) {
  const res = await fetch(url, options);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

async function getCartLines() {
  const cart = getCart();
  const products = await api('/api/products');
  return products.filter((p) => cart[p.id]).map((p) => ({ ...p, quantity: cart[p.id] }));
}

const totalOf = (lines) => lines.reduce((sum, line) => sum + line.price * line.quantity, 0);

function summary(lines, total) {
  return el('div', { className: 'summary' },
    ...lines.map((line) => el('div', { className: 'row' },
      el('span', {}, `${line.name} × ${line.quantity}`),
      el('span', {}, money(line.price * line.quantity)))),
    el('div', { className: 'row total' }, el('span', {}, 'Total'), el('span', {}, money(total))));
}

function showEmpty(text) {
  content.replaceChildren(el('p', {}, text), el('a', { href: '/', className: 'button' }, 'Browse products'));
}

const pages = {
  async shop() {
    const products = await api('/api/products');
    content.append(...products.map((product) => {
      const button = el('button', { type: 'button' }, 'Add to cart');
      button.setAttribute('aria-label', `Add ${product.name} to cart`);
      button.addEventListener('click', () => {
        const quantity = getCart()[product.id] ?? 0;
        if (quantity >= MAX_QUANTITY) {
          message.textContent = `You can order up to ${MAX_QUANTITY} of each item.`;
          return;
        }
        setQuantity(product.id, quantity + 1);
        message.textContent = `${product.name} added to cart.`;
      });
      return el('article', { className: 'product' },
        el('div', { className: 'picture' }, picture(product.id)),
        el('h2', {}, product.name),
        el('p', { className: 'muted' }, product.description),
        el('div', { className: 'row' }, el('strong', {}, money(product.price)), button));
    }));
  },

  async cart() {
    const lines = await getCartLines();
    if (lines.length === 0) return showEmpty('Your cart is empty.');

    const rows = lines.map((line) => {
      const input = el('input', { type: 'number', min: 1, max: MAX_QUANTITY, value: line.quantity });
      input.setAttribute('aria-label', `Quantity of ${line.name}`);
      input.addEventListener('change', () => {
        const quantity = Math.floor(Number(input.value));
        setQuantity(line.id, Math.max(1, quantity || 1));
        run(pages.cart);
      });
      const remove = el('button', { type: 'button', className: 'link' }, 'Remove');
      remove.setAttribute('aria-label', `Remove ${line.name}`);
      remove.addEventListener('click', () => {
        setQuantity(line.id, 0);
        run(pages.cart);
      });
      return el('div', { className: 'cart-line' },
        el('div', { className: 'picture' }, picture(line.id)),
        el('div', {}, el('strong', {}, line.name), el('div', { className: 'muted' }, `${money(line.price)} each`)),
        input, remove, el('span', { className: 'line-total' }, money(line.price * line.quantity)));
    });
    content.replaceChildren(...rows,
      el('div', { className: 'row total' }, el('span', {}, 'Total'), el('span', {}, money(totalOf(lines)))),
      el('a', { href: '/checkout', className: 'button' }, 'Go to checkout'));
  },

  async checkout() {
    const lines = await getCartLines();
    if (lines.length === 0) return location.replace('/cart');

    const form = document.getElementById('checkout-form');
    content.append(el('h2', {}, 'Summary'), summary(lines, totalOf(lines)));
    document.getElementById('checkout').hidden = false;

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button');
      button.disabled = true;
      message.textContent = '';
      try {
        const order = await api('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customer: Object.fromEntries(new FormData(form)),
            items: lines.map(({ id, quantity }) => ({ id, quantity })),
          }),
        });
        save('orders', [order, ...load('orders', [])]);
        save('cart', {});
        location.href = `/orders?placed=${order.id}`;
      } catch (err) {
        message.textContent = `Your order was not placed. ${err.message}`;
        button.disabled = false;
      }
    });
  },

  async orders() {
    const orders = load('orders', []);
    if (orders.length === 0) return showEmpty('You have no orders yet.');

    const placed = new URLSearchParams(location.search).get('placed');
    if (orders.some((order) => order.id === placed)) {
      message.textContent = `Thank you. Order ${placed} is placed.`;
    }
    content.append(...orders.map((order) => el('article', { className: 'order' },
      el('h2', {}, `Order ${order.id}`),
      el('p', { className: 'muted' }, new Date(order.createdAt).toLocaleString()),
      summary(order.items, order.total),
      el('p', { className: 'muted' }, `Delivering to ${order.customer.name}, ${order.customer.address}`))));
  },
};

function run(page) {
  page().catch((err) => {
    console.error(err);
    message.textContent = 'This page could not load. Refresh to try again.';
  });
}

showCartCount();
run(pages[document.body.dataset.page]);
api('/health')
  .then(({ instance }) => { document.getElementById('instance').textContent = instance; })
  .catch(() => {});
