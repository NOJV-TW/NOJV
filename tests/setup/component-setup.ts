window.matchMedia ??= (query: string) =>
  Object.assign(new EventTarget(), {
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
  }) as unknown as MediaQueryList;

Element.prototype.animate ??= function animate() {
  return { cancel: () => undefined, finished: Promise.resolve() } as unknown as Animation;
};
