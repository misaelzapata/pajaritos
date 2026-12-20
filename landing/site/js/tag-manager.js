// Google Tag Manager (container GTM-5FP7QCNB), the landing page's analytics. The data layer
// starts here, before gtm.js loads; signup.js adds a «sign_up» event with the choice and the language (never the email).
window.dataLayer = window.dataLayer || [];
function gtag() {
  window.dataLayer.push(arguments);
}
gtag("js", new Date());

// gtm.js is added from here rather than named in the page: a browser reading ahead in the page would fetch it even for
// a page that js/app-links.js stops and sends on to the app.
{
  const loader = document.createElement("script");
  loader.async = true;
  loader.src = "https://www.googletagmanager.com/gtm.js?id=GTM-5FP7QCNB";
  document.head.append(loader);
}
