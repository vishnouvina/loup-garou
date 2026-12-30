'use strict';
// @ts-check

(() => {
  const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-screen]')]);
  const panels = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-screen-panel]')]);
  const note = /** @type {HTMLElement} */ (document.getElementById('preview-action-note'));
  const notify = () => {
    note.textContent = 'Démonstration statique : aucune action n’a été envoyée.';
    note.hidden = false;
  };
  const activate = (name, moveFocus = false) => {
    for (const tab of tabs) {
      const selected = tab.dataset.screen === name;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected && moveFocus) tab.focus();
    }
    for (const panel of panels) panel.hidden = panel.dataset.screenPanel !== name;
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activate(tab.dataset.screen));
    tab.addEventListener('keydown', (event) => {
      let next = null;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = tabs.length - 1;
      if (next === null) return;
      event.preventDefault();
      activate(tabs[next].dataset.screen, true);
    });
  });
  document.querySelectorAll('[data-preview-action]').forEach((button) => button.addEventListener('click', notify));
  document.querySelectorAll('[data-preview-form]').forEach((form) => form.addEventListener('submit', (event) => {
    event.preventDefault();
    notify();
  }));
  document.querySelectorAll('[data-stepper]').forEach((element) => {
    const stepper = /** @type {HTMLElement} */ (element);
    const valueNode = stepper.querySelector('.stepper-value');
    const render = () => {
      const value = Number(stepper.dataset.value);
      valueNode.textContent = String(value);
      for (const buttonElement of stepper.querySelectorAll('[data-step]')) {
        const button = /** @type {HTMLButtonElement} */ (buttonElement);
        const next = value + Number(button.dataset.step);
        button.disabled = next < Number(stepper.dataset.min) || next > Number(stepper.dataset.max);
      }
    };
    stepper.querySelectorAll('[data-step]').forEach((buttonElement) => {
      const button = /** @type {HTMLButtonElement} */ (buttonElement);
      button.addEventListener('click', () => {
        const next = Number(stepper.dataset.value) + Number(button.dataset.step);
        stepper.dataset.value = String(Math.min(Number(stepper.dataset.max), Math.max(Number(stepper.dataset.min), next)));
        render();
      });
    });
    render();
  });
  document.querySelectorAll('[data-pick-group]').forEach((group) => {
    group.querySelectorAll('[data-pick]').forEach((button) => button.addEventListener('click', () => {
      for (const candidate of group.querySelectorAll('[data-pick]')) {
        const selected = candidate === button;
        candidate.classList.toggle('pick-selected', selected);
        candidate.setAttribute('aria-pressed', String(selected));
      }
    }));
  });
  activate('join');
})();
