class CustomNavbar extends HTMLElement {
  toggle = null;

  connectedCallback() {
    this.toggle = this.querySelector('.custom-navbar__toggle');
    this.toggle?.addEventListener('click', this.onToggle);
    this.addEventListener('keydown', this.onKeydown);
  }

  disconnectedCallback() {
    this.toggle?.removeEventListener('click', this.onToggle);
    this.removeEventListener('keydown', this.onKeydown);
  }

  get open() {
    return this.dataset.open === 'true';
  }

  set open(value) {
    this.dataset.open = String(value);
    this.toggle?.setAttribute('aria-expanded', String(value));
  }

  onToggle = () => {
    this.open = !this.open;
  };

  onKeydown = (event) => {
    if (event.key !== 'Escape' || !this.open) return;
    this.open = false;
    this.toggle?.focus();
  };
}

if (!customElements.get('custom-navbar')) {
  customElements.define('custom-navbar', CustomNavbar);
}
