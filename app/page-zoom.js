export function preventPageZoom(doc) {
  const options = {capture:true, passive:false};
  doc.addEventListener('wheel', event => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
  }, options);
  for (const type of ['gesturestart','gesturechange','gestureend']) {
    doc.addEventListener(type, event => event.preventDefault(), options);
  }
  doc.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && ['+','=','-','0'].includes(event.key)) {
      event.preventDefault();
    }
  }, options);
}
