class CustomProductGrid extends HTMLElement {
  connectedCallback() {
    this.addEventListener('click', (event) => this.handleClick(event));

    this.querySelectorAll('dialog[data-cpg-modal]').forEach((dialog) => this.setupDialog(dialog));

    if (window.Shopify && window.Shopify.designMode) this.watchThemeEditor();
  }

  setupDialog(dialog) {
    // A click that lands on the dialog itself (not its children) is a click on
    // the backdrop, because the inner wrapper covers all of the padding.
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) this.close(dialog);
    });
    dialog.addEventListener('close', () => {
      document.documentElement.classList.remove('cpg-scroll-lock');
    });

    const form = dialog.querySelector('form[data-cpg-form]');
    if (!form) return;

    // Start from the variant data Liquid rendered; refreshProduct() swaps in
    // live data once the dialog is opened.
    const json = dialog.querySelector('[data-cpg-variants]');
    dialog.cpgVariants = json ? JSON.parse(json.textContent) : [];

    form.addEventListener('change', (event) => {
      const errored = event.target.closest('.custom-product-grid__select--error');
      if (errored) errored.classList.remove('custom-product-grid__select--error');
      this.updateVariant(dialog);
    });
    form.addEventListener('submit', (event) => this.submitForm(event, dialog));

    this.updateVariant(dialog);
  }

  watchThemeEditor() {
    // Opening/closing along with block selection makes the modals editable
    // in the theme editor.
    document.addEventListener('shopify:block:select', (event) => {
      const tile = event.target.closest('[data-cpg-modal-id]');
      if (tile && this.contains(tile)) this.open(document.getElementById(tile.dataset.cpgModalId));
    });
    document.addEventListener('shopify:block:deselect', (event) => {
      const tile = event.target.closest('[data-cpg-modal-id]');
      if (tile && this.contains(tile)) this.close(document.getElementById(tile.dataset.cpgModalId));
    });
  }

  handleClick(event) {
    const dot = event.target.closest('[data-cpg-open]');
    if (dot) this.open(document.getElementById(dot.dataset.cpgOpen));

    const closer = event.target.closest('[data-cpg-close]');
    if (closer) this.close(closer.closest('dialog'));
  }

  open(dialog) {
    if (!dialog || dialog.open) return;
    dialog.showModal();
    document.documentElement.classList.add('cpg-scroll-lock');
    this.refreshProduct(dialog);
  }

  close(dialog) {
    if (dialog && dialog.open) dialog.close();
    // The dialog's own `close` event also does this, but a task later; keep the
    // page scrollable the instant a close is requested.
    document.documentElement.classList.remove('cpg-scroll-lock');
  }

  async refreshProduct(dialog) {
    const handle = dialog.dataset.productHandle;
    const productId = Number(dialog.dataset.productId);
    if (!handle || dialog.cpgRefreshed) return;
    dialog.cpgRefreshed = true;

    const root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';

    try {
      const response = await fetch(`${root}products/${handle}.js`);
      if (!response.ok) return;
      const product = await response.json();
      if (product.id !== productId) return;

      const rendered = dialog.cpgVariants || [];
      dialog.cpgVariants = product.variants.map((variant) => {
        // Keep the Liquid-formatted price string when we have one so the
        // money format stays consistent with the rest of the theme.
        const known = rendered.find((candidate) => candidate.id === variant.id);
        return {
          id: variant.id,
          available: variant.available,
          options: variant.options,
          price: known ? known.price : this.formatPrice(variant.price),
        };
      });

      this.updateVariant(dialog);
    } catch (error) {
      // Offline or blocked request: the server-rendered data still works.
    }
  }

  formatPrice(cents) {
    const currency = (window.Shopify && window.Shopify.currency && window.Shopify.currency.active) || 'USD';
    try {
      return new Intl.NumberFormat(document.documentElement.lang || undefined, {
        style: 'currency',
        currency,
      }).format(cents / 100);
    } catch (error) {
      return (cents / 100).toFixed(2);
    }
  }

  updateVariant(dialog) {
    const form = dialog.querySelector('form[data-cpg-form]');
    if (!form) return;

    const variants = dialog.cpgVariants || [];
    const count = Number(form.dataset.optionCount) || 0;
    const data = new FormData(form);

    const chosen = [];
    for (let i = 0; i < count; i += 1) chosen.push(data.get(`option-${i}`) || '');

    let variant = null;
    if (chosen.every((value) => value !== '')) {
      variant = variants.find((candidate) => chosen.every((value, i) => candidate.options[i] === value)) || null;
    }

    form.querySelector('input[name="id"]').value = variant ? variant.id : '';

    const price = dialog.querySelector('[data-cpg-price]');
    if (variant && price) price.textContent = variant.price;

    const submit = form.querySelector('[data-cpg-submit]');
    if (submit) {
      const soldOut = Boolean(variant) && !variant.available;
      submit.disabled = soldOut;
      submit.querySelector('[data-cpg-submit-label]').textContent = soldOut
        ? submit.dataset.soldOutLabel
        : submit.dataset.addLabel;
    }
  }

  bonusVariantFor(form) {
    const bonusId = Number(this.dataset.autoAddId);
    if (!bonusId) return null;

    const picks = {};
    form.querySelectorAll('fieldset[data-option-name]').forEach((fieldset) => {
      const control = fieldset.querySelector('select, input:checked');
      if (control && control.value) picks[fieldset.dataset.optionName.toLowerCase()] = control.value.toLowerCase();
    });

    const color = picks.color || picks.colour;
    return picks.size === 'm' && color === 'black' ? bonusId : null;
  }

  async submitForm(event, dialog) {
    event.preventDefault();
    const form = event.currentTarget;
    const idInput = form.querySelector('input[name="id"]');

    if (!idInput.value) {
      // An option (e.g. size) is still on its placeholder: point the buyer at it.
      const missing = Array.from(form.querySelectorAll('select[data-cpg-option]')).find((select) => !select.value);
      if (missing) {
        missing.closest('.custom-product-grid__select').classList.add('custom-product-grid__select--error');
        missing.focus();
      }
      return;
    }

    const submit = form.querySelector('[data-cpg-submit]');
    const label = submit.querySelector('[data-cpg-submit-label]');
    submit.setAttribute('aria-busy', 'true');

    const items = [{ id: Number(idInput.value), quantity: 1 }];

    // Certain picks earn a companion product; it goes into the same request
    // so the cart updates in one round trip.
    const bonusId = this.bonusVariantFor(form);
    if (bonusId) items.push({ id: bonusId, quantity: 1 });

    try {
      const response = await fetch((window.routes && window.routes.cart_add_url) || '/cart/add', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/javascript',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          items,
          sections: 'cart-icon-bubble',
          sections_url: window.location.pathname,
        }),
      });
      const data = await response.json();
      if (data.status) throw new Error(data.description || data.message);

      this.updateCartBubble(data.sections);

      label.textContent = submit.dataset.addedLabel;
      setTimeout(() => {
        label.textContent = submit.dataset.addLabel;
        this.close(dialog);
      }, 1200);
    } catch (error) {
      const message = dialog.querySelector('[data-cpg-error]');
      if (message) message.hidden = false;
    } finally {
      submit.removeAttribute('aria-busy');
    }
  }

  updateCartBubble(sections) {
    const bubble = document.getElementById('cart-icon-bubble');
    if (!bubble || !sections || !sections['cart-icon-bubble']) return;

    const parsed = new DOMParser().parseFromString(sections['cart-icon-bubble'], 'text/html');
    const inner = parsed.querySelector('.shopify-section');
    bubble.innerHTML = inner ? inner.innerHTML : sections['cart-icon-bubble'];
  }
}

if (!customElements.get('custom-product-grid')) {
  customElements.define('custom-product-grid', CustomProductGrid);
}
