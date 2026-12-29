const STYLE_FILES = [
  "css/shared.css",
  "css/watch.css",
  "css/settings.css",
  "css/visits.css",
  "css/visit-window.css",
  "css/photo.css",
  "css/dialogs.css",
  "css/qr-scanner.css",
  "css/about.css",
  "css/more.css",
  "css/layout.css",
  "css/language.css",
  "css/multivista-ribbon.css",
  "css/welcome.css",
  "css/camera-home.css",
  "css/camera-glass.css",
  "css/welcome-art.css",
  "css/settings-groups.css",
  "css/sidebars.css",
  "css/field-guide.css",
  "css/finder-choices.css",
  "css/settings-art.css",
  "css/brand-options.css",
  "css/range-controls.css",
  "css/date-choices.css",
  "css/visit-detail.css",
  "css/stats-dashboard.css",
  "css/install-guide.css",
];
const LAST_RELEASE_VERSION = "v111";
// Cache the app and its models for offline use.
// tools/bump_version.mjs writes VERSION, the page version and each file's SHA-256.
// A release is saved whole and activates only when every open app page agrees; see docs/UPDATES.md.
// Existing pages and Multivista read this exact single-quoted version declaration.
// prettier-ignore
const VERSION = 'pajaritos-v1.0.0-rc.1';
// CORE lists the release files and hashes. Saving PAGE last marks the verified release as complete.
const CORE = [
  ["js/core/error-reason.js", "9d18d7dbf1a25c636efdf748bfe07c0d48f773af62a13d614c37e6a283453c74"],
  ["js/core/error-report.js", "43ce476c5a640e05091fe916f1a1bb9e7f631ade36af93e164f640bcdfcb3645"],
  ["js/core/flags.js", "bf599be97172dc862508e40e1427f9e0218bbc92b2ffff5a482de749b45ad84c"],
  ["js/country/detection.js", "028bbc04795da45dfeea1ce978feb2df574880cde150fd6c16762692a088e3e8"],
  ["js/country/flags.js", "e21c0cfb1a5a1470ebe60bc45dac0656cc49b459de92fb1cb8ab3cf53ce6bdcf"],
  ["js/country/names.js", "8562347366847e22bbd9c43eb59f7028c13007529ea8404f2d6ba551815ca09d"],
  ["js/country/switch.js", "4d050193a91e5d2dfbd18be10299bd4a3336a7e187f34d6e3e41d26296a91694"],
  ["js/country/selection.js", "c0b5c3e66ef8b62c139e50f9646f9187539ea2a50c49dce5f18fa2e2a4ea415e"],
  ["js/country/time-zones.js", "9b59bad239040019015dacc57850ba6df1bb2d013857cfa16cc5a99594e22186"],
  ["js/screens/country-picker.js", "a0b953a8a694c8bebe14ff1cbecc70ee10541227af1defd1b469359b3c508123"],
  ["js/species/offline-region.js", "3a311e3bcb4c86b13b833166a9f05bd33c40cdd0d5f8330ee3e83fdbbff2a6cc"],
  ["js/species/regional-package.js", "f00979d4a4bb2919172ec85d090d4b4624a0bee50170c725b8c47f4c28f41c18"],
  ["js/species/selected-list.js", "fb3ae124af4bc6fcf798b005957b08b8253af8019ac00196e7b8071d3dc618b0"],
  ["js/species/regions.js", "024a0b7043df26e459ee32c5b352264cf72a13ed0754b935cca2b4c36b2a2a41"],
  ["species-worker.js", "7bbc4ea547950a7079d001005435e05ca13eab04363bd82d5029f51279ec1dce"],
  ["lib/msgpack.min.js", "b8a17e747e3794b4032d46179cfaa49a61604bd20e0ff92060cea673b5adfbc2"],
  ["lib/engine-wire.js", "1b0006ae0a25bc64d5b5d66b30bbf246d884b8dbcb76c656f598eff5e1b9fd0c"],
  ["js/protocol/engine-wire.js", "ab9c4903749782cf4c2a18210a97747d5cd3057b4497b6238cb63ac5aa3d976e"],
  ["licencias/msgpack.txt", "65d0cbaefd207a1db77c41c920b8ef8e758d62295624862165e85a816cdce3d0"],
  ["js/screens/visit-window.js", "eecb18c1b7f93907c5e24273f4ff8d16f1e1195daadfac455740c1d21f63469f"],
  ["css/visit-window.css", "53caa61da8dc1d2d5a67aa4203e2a6fa6398feb2f2fa39bb173e19674f56e4ee"],
  ["img/privacy-no-video.svg", "75392158819fcb107600f169840378fe11b3393466fe65d3634703a177d23de8"],
  ["img/privacy-pets.svg", "66f065f2a427416eb83e9547b89860cbe34e89544470e413fb8eb43b23c0091a"],
  ["img/privacy-people.svg", "b9ffadee693b05622a94cd870358f44b5cfa9ad25934a04440796bbf3da776b6"],
  ["img/welcome/species.png", "b210abd401291afa00691c9cbe6a96284545a4e7174d1b395fff20fecd11592e"],
  ["img/welcome/near.webp", "56f791d82bbff04e63afada6472c8fce09303743ce2ad4afe58f92bd3f3b998b"],
  ["img/welcome/near-night.webp", "a9079676f45495fbf175c93830e68424d598becd46d34565f2fa7e6c92f0620f"],
  ["img/welcome/moon.webp", "9c8dc09de3409e9169ee79ac0efffe374d34f4b1817b86380fc29a18f5638163"],
  ["img/welcome/middle.webp", "a0cc178223da799db6598acf5c81410ca9ccaa2fc6b1cfa81df56c0dee81d1c6"],
  ["img/welcome/middle-night.webp", "3616c275a0e7fdf3b4ea5bffc1a60b0e197389705b36587307a5162971237753"],
  ["img/welcome/far.webp", "ec186d8fd91076a826cecb303c371ea12bf0d837e7f502f19d8716cb44c588ad"],
  ["img/welcome/far-night.webp", "0b6bbe399c616344a41bb84bb804e008a818efcef2a5e60551eb756974cf3a9d"],
  ["img/welcome/cloud.webp", "836d955f762769b12ed232eaf580f97eaab37449a665b905520c02048eb48fbf"],
  ["css/welcome-art.css", "b3f13af8d02634ad3895d2933a5768bb258cf7c5fb29e77ce4c27abbd7128010"],
  ["css/camera-home.css", "848c11183dfa66b5782b5441b3d7b1c7f54c104f2f65fa80e6351c12ae78a4e1"],
  ["css/settings-groups.css", "4f3de3dd869c88a70827562e6b28376feaaf0a3cf534b28df3dccdab01354645"],
  ["js/screens/photo-examples.js", "7fa19d1a7508c14c985b175ee2732f382bdf79e25b3d6bec568fb09019a46b1c"],
  ["css/sidebars.css", "9db7c0d677507a9f1bb3664f3a92e554ddc70cec2b024ac287f750799e2e84b6"],
  ["js/screens/settings-groups.js", "c1af0a32318ddfbdc416835ea334dbbc0bb45b79dc387fc9ae7954229f71e60d"],
  ["css/camera-glass.css", "2474063964e705cdabcd201b0b4a4e147b5b1855ed2745ebc98949d3e93a05c6"],
  ["js/screens/camera-home.js", "060edc76ba73cb66741cbbca04f6aa7ff40567fe7cf1c7a5c56bbbb55462728d"],
  ["js/screens/field-guide-view.js", "d6ead299fbd6a0eed6af949c04e20dd9fe756d1910582d0f7e8ea86e3bffd0dc"],
  ["js/screens/field-guide.js", "6aff8943c8e351cf3d40e3ddab96c8da10a05fa3bc5da42b41edc2afb0be285a"],
  ["img/welcome/album.json", "bbd3a818b3aa69419900b6ee04fe906d66ea8d3bdf258cf1b6d34bffb395ad3e"],
  ["css/field-guide.css", "f300ed9924124a2a8bf82d9d972bfa178602a718da349700931ef36299ed0bfe"],
  ["js/screens/finder-options.js", "5710d27e39f1acf89e635a0d733b5968825f310b57d45d9c0f6059b47ed25712"],
  ["css/finder-choices.css", "f669e28f7350b59671162fd298114b851e0fe7b6568ceff2563b21120d9cb117"],
  ["css/settings-art.css", "c8578f4b0117b32a75a0e6df30354935b6593912d003a7aec35b47e49b1e0ae0"],
  ["js/screens/install-guide.js", "57062543425c053af8ea71613cc6e0d36ebc11eea12c7d1e906b9b4feaa1e299"],
  ["css/install-guide.css", "8eef12e0d89480b8184233f4ff9e2b1e96f11b5d4ded1b04828a52071e7c3546"],
  ["js/screens/stats-dashboard.js", "8bd677a9c50358ea5247b7007e0805c558280ec5c892470c6d7b0f983d300444"],
  ["css/stats-dashboard.css", "16d32ef2b3d673f89b57f7a59cef1e4a7a96601a2661b5001ec233dfa19947dd"],
  ["js/screens/visit-filters.js", "704c3b0680ccde4f5e1749ed02abd0523867ac1ecd3e900f01401a1b4ae029a2"],
  ["js/screens/date-choices.js", "b28579b8efd70a300ef321812e4966d25f51feb9ec4da4b351c5fcfafc3e5c8c"],
  ["css/date-choices.css", "0aaca35e2d9018780f8579d00ea94fd7f3b6a3859741404605ec6c593b503b73"],
  ["img/welcome/plateau-far-night.webp", "47c2daa2be483aedcddea2ce05410e65ea497434efb9365b5df3a8e65d8ede82"],
  ["img/welcome/plateau-far.webp", "a717de6aace347e79a409557bb253c601669257ef0e55b9fbb617cb4372de276"],
  ["img/welcome/plateau-middle-night.webp", "c032adb6dff91f4f259b38736eb9866af92fac40a5c814b19012e2c959f039ce"],
  ["img/welcome/plateau-middle.webp", "e36ae6017aeaa8a57a458120f9e0e839b61a80a883f6eb2cc509bee30772de15"],
  ["img/welcome/plateau-near-night.webp", "2fabcd16103822c3dd23682b520c4efb29d1434a1f8a43cd5c2ed321dbbb193c"],
  ["img/welcome/plateau-near.webp", "e0d4f1ee6fa80ea77f849b285a2743291fc1484ff11022c0272b0b0fcf428799"],
  ["img/brand/pole-4.webp", "031293382632738368ff061bb6908684ed2ca5ad3786336675ba3d69afcf0b0d"],
  ["img/brand/pole-tall-3.webp", "34b6befb8c40719e6436ee070ef8ccee0803b531e492c5fe75e2210e819b8ff4"],
  ["img/brand/pole-3.webp", "30c7a79d338e0ca417af1ca8a583d955a7a5882132bb43a53b95623a183053c1"],
  ["img/brand/pole-tall-2.webp", "ae0d59eda874b00febc1e3bb24d0241ee3e4731f83228fb6c9c53f3895727706"],
  ["img/brand/pole-2.webp", "ad05fe2d825a51084b26734137fe2ea34c98ed78eba5ae9b0f9296a37b4ec4fe"],
  ["img/brand/pole-1.webp", "d47f1679ffa91b81fa1bbaeffb5c6984908b315653ae35a0a041eaa17c4d6a47"],
  ["js/screens/finder-check.js", "e3d988bea740f67d082bf2d93ec283635f7d03ec531a55055eddb748ac5ca67b"],
  ["js/screens/range-controls.js", "ca51617fe7457be9e40bfe71ea71965b6a58e7e4a3c5b89cc62831af42b43096"],
  ["css/range-controls.css", "f2aa3ddfd1c85e8ceccdaf1fc4665a47b97cc644a1c8eec06049b9be06b27e83"],
  ["img/brand/pole-tall-4.webp", "c7ae608e492b4b6cd8b20b3c0878b941aa56cbb5e911ace907b15d4e269b8552"],
  ["img/brand/pole-tall-1.webp", "3b34d713c4497b345d2dda234ca9acc13808780403d318f6de1333faf1b50029"],
  ["js/screens/brand-options.js", "e49984fdad45c080b70d45c7e5d9570876834b3e7fde30d9241695929689ac9e"],
  ["css/brand-options.css", "0bc0bd55b386c7267eddbb42f46fa65d184645ffd9ac752a89113e52c0a71bf1"],
  ["js/ui/screen-failure.js", "8a29f31a072d81a4349637a097e5827c4dfc81c475bf66bc5eb15735736a395d"],
  ["js/visits/visit-run.js", "8d3181ed85790f9f108ea7512ce917ee7d324473b9c6613eda82d2e19675b9c6"],
  ["css/visit-detail.css", "656d4ac0f7629b0e1b04ecb81c050bebc4dc1c02de8f0e5f23d856471cb306b6"],
  ["js/screens/date-periods.js", "cea7560777644897d31d3d35055553ea3253a62add3389ded4ed7a94f5ccce77"],
  ["js/i18n/finder-text.js", "b85f76c99e0ca7507544ae1d471aecfba48d60f11d21c4292d7b448aa46306c3"],
  ["js/i18n/language-switch.js", "b07a3369b25adec0cd01a681ebb3a178af38e8900d0befcbeeab936a06aece82"],
  ["js/i18n/text-bindings.js", "bcf035eaab1413853002db5af55aa51436464678502214eadf128b1eef06bf83"],
  ["locales/en.js", "9878804b44c708a55ea15a33f67cc08ed28ceebb3e73f86bb2514d0537ede857"],
  ["locales/ja-birds.js", "2c6f6965dbd032054eecddaeb67ef12b280c696b513f8d530b6e41e4c6932d5f"],
  ["locales/pt-credits.js", "0f019b2aa6836dcbd5be4ee5f937eaea8320168d252afc408732fbd072069abc"],
  ["locales/ja-credits.js", "ac0600d4eb478213cf410347da9a27e88004880ea841f4c9d483797d8c564f5d"],
  ["locales/ja-display.js", "6e957379c58cc136c11e41c4dbba31cfa987559d4d6a37c6f7fe7f226a3b9531"],
  ["locales/pt-birds.js", "0b91bae60bed795b0b9f496cce68051bb02eeec61c36d2ee74e0c8ae5741456a"],
  ["locales/pt.js", "b101fcb97d74a0b96174d40cf9634d737894bf9752d806800071b156b33c1d39"],
  ["locales/ja.js", "0e4f4304a95d8d2ff5920b4100b5fcee14d40cdaf8f8f398d97ba42719fd9bbc"],
  ["locales/es.js", "aecf3a552dbb50e03cf5e197315d46de07be8ae03d443027653a2d1d1ccc493c"],
  ["./", "2c135b7ebeee28df71f588e20f1d383081625c6df789199a22cddbae1478a860"],
  ["icons/favicon.ico", "c7374f8e51128feda0a889d00d47716f709bbba8fe34c9b858895f8980e5ca46"],
  ["icons/icon-180.png", "023f98ffe098617ac50043e8c5676c9c7faeb493a4d9a8b3ec3c7e98c1f12b28"],
  ["icons/icon-192.png", "62781e0db5a7efaf56eabada3d9d55fc1d2c54370f78082c12a41136f31ff132"],
  ["icons/icon-28.png", "0babf17fade889bb4884fb8041362e5c9dd8863d9059c199d22b86b1e3a2b803"],
  ["icons/icon-64.png", "93dabbace30a390189226c42a1f23ae4b2f5370970fcc4bd452b43b619f62a8b"],
  ["icons/icon-96.png", "ad0b81fd83289dc13555d934e0c9fd8dd7e5dbd403defdb34298757c58b7af87"],
  ["icons/icon-512.png", "4e68aada22b7e0e9054b03e96bf70479d13370c633f119751dfa7440a9f0f049"],
  ["img/icon-cookie.svg", "ed376dec927f58b59af34814034526aceb7af353ee5b8aeef3edc8f937e27c8c"],
  ["img/icon-settings.svg", "a04fdbba0886dc28a7ddb5083512c25a897c79784aa51dbe20e8edf4f6da74ae"],
  ["img/icon-delete.svg", "1de4749f57e99940edca5a7746a6002eaaabaf1906ec1889b0fdbdede4e9019a"],
  ["img/icon-folder.svg", "2b1baefaa6f4508b62ff6c5991d8d04da9d71cf61cff14373b6ed7d4d608e30c"],
  ["img/icon-family.svg", "36845de7c1102c428d959dace892cc4c34ab3bdfc3f45cd4aac51ff1b41f7963"],
  ["img/icon-photo.svg", "2fd4cfd0290c7124bc6e57884c44dae2ec6d0971a799e0555dae58420be09c6d"],
  ["img/icon-gallery.svg", "27ef59526e310c0ef5e6bee54de0cb2088cc4101b97e17ecc2466239a48182fe"],
  ["img/icon-save.svg", "7e32c2f7444aea316fc43bd41b13410067f66940d5c00678678b702eb9993e3e"],
  ["img/icon-highlights.svg", "364917f018ee6c598e67dd5b07d6d934ff09d63800a18fdc72bb657e3633c92b"],
  ["img/icon-video.svg", "f41ff1f6442075e70afd363778a1382825050ad0490af457ed2cdebc1882c1ef"],
  ["img/icon-visits.svg", "081b1c3599934e775f23b67b588b84ff8d8e6ebc291bdfbd4faa00a1c6c9cb7a"],
  ["img/idle-camera.svg", "f05f108b023ee9c00dce340a7d9e1848207965e78e85a00e6daa36437bce58c4"],
  ["img/family.webp", "2bc1bfbbcd97a6a382264ab58154e195a5dacac63306bb4660942f1a2cf5becf"],
  ["img/empty-visits.webp", "76c50e0cb79b3ff0131d6254a6e6f1e3013e0c0cb5125c42ca6b8d3dc6076b59"],
  ["img/cordoba-arch.webp", "e62b12801cf43f66265b3888f0c745560764b23099e3b128e84bb5ed1c530eed"],
  ["img/brand/wordmark-a.webp", "575ea9651baca81180de4c593c680065e9e74aefd814f96fc7db004b2956bdc6"],
  ["img/brand/wordmark-a-2x.webp", "3480f0b983c3d0090ce74b18ccb590906540bb2f06e8113b32fe644764819689"],
  ["img/brand/word-alone.webp", "b4b25ec92532b240d0e2c805482a351b755838bc655b6c94c08420782b1d959e"],
  ["img/brand/word-alone-2x.webp", "9986bb0085d7e1f415d874406887ee5eaf4f2b381336db3198fe843408d00ab5"],
  ["img/brand/word-alone-3x.webp", "0bc44487d36f0474eab821cad5d8b83087339385d44bb87ae72227d838f3893b"],
  ["img/brand/word-alone-dark.webp", "6bfc848c8de2b434befbbc556a31d1eff5014e8fe4103312b24dc568c52d0cd9"],
  ["img/brand/word-alone-dark-2x.webp", "0e2b72333eeabff8b0bca4dacb9ed133844cec44b54e295412c8dc1668526f4d"],
  ["img/brand/word-alone-dark-3x.webp", "cc434b02466c419dd33f14827a49840bde9d18e40bfd35379a1fdd2e3d4798cf"],
  ["img/examples/rufous-hornero-573966082.webp", "c5181e0170412693cb94d8f20bdff5459be0ce8b44e8ba22230280a9551dc0e1"],
  [
    "img/examples/red-crested-cardinal-445222630.webp",
    "3348633565396290d275b32c97a567dcf2cbeef329ed69e0dd54c6de28a68a26",
  ],
  ["img/examples/great-kiskadee-225023154.webp", "aac24931051aef77a5906d566431b884b820032370c12838225b89b8703e1b67"],
  ["img/examples/rufous-hornero-703057388.webp", "2db9d628ec074f3d76d2fa3c811d68999b899ea8c61b40bfd533ec9cfbc940ad"],
  [
    "img/examples/blue-and-yellow-tanager-98228359.webp",
    "2971eb46b9376af1eb9a77f666cea71700d0f3752e87dedf4e33cd3470256158",
  ],
  [
    "img/examples/rufous-bellied-thrush-12698109.webp",
    "34ed836ed5c244626df355aa8dd99e09e9f9e198e1d692a5cb883898fc9599ba",
  ],
  ["img/examples/rufous-hornero-172570900.webp", "fb5fa939c25f77e1de3a6ab922f618ac260f5bbfa896226c50f188b9a21d7108"],
  [
    "img/examples/glittering-bellied-emerald-606161831.webp",
    "eeccf24e5014919f6aa04daa5315b26ee27c3d19d2167900a4398623e5c946e3",
  ],
  ["img/examples/great-kiskadee-188781851.webp", "ee0d84df18e592d60d103306d515250d9b24f970ef5fb346c4b22d6e36f4cffb"],
  [
    "img/examples/chalk-browed-mockingbird-50458740.webp",
    "11ce59a8a8888fe0e93f728e0cdba868dabe5a3e2b85dcc80a885a3873b4c935",
  ],
  ["icons/icon-maskable-512.png", "9deb6fe20d7280cfd7293af10cc6ff7af3388fe24d9d6405e49deb712b53da61"],
  ["index.html", "2c135b7ebeee28df71f588e20f1d383081625c6df789199a22cddbae1478a860"],
  ["css/shared.css", "c654f4f5053fd388672f0a80d0dd675d6210587a2ef22b7544a1a8b0ff92db9d"],
  ["css/watch.css", "311922c1ce3fe54603981115d578ee0a54c69942e78fe582716538484ebc37e2"],
  ["css/settings.css", "b9b1660df6197897930cbf8123977de61e99185cecede6578f4978e2c6f899cc"],
  ["css/visits.css", "2e13a9d24e8d90cd56f10cc130f850b655311f34af9b01ba82697de3d82dfe1e"],
  ["css/photo.css", "8efaf4ab1e733e53f8bc68bea3dc9209544e31e3d3bc1f2d71f3f1fb0fdec940"],
  ["css/dialogs.css", "f5d70048b233fb7e75ff87f398d4c354f7a0016174f7a62fd599a3aa32480bbd"],
  ["css/about.css", "56d7b3754e9af058b8a7297fd1b0ffe9a27ec0c97a452e4e957b8cfa38b94b19"],
  ["css/layout.css", "77e6dba19adb29af9dd9da8d0cbb1f226861463872391b5523c384c42c9e911a"],
  ["css/more.css", "91e8ee27dad4bfbc813c829a2228964ed19ea669d75f691b76bf4c4ceea4c55b"],
  ["css/language.css", "cfa909e0c7a0671d16f824a90171231e26b4a8ea6210ac8d9818a26916937ede"],
  ["css/multivista-ribbon.css", "d9cbb0b65523f0c09481a95d72b15cc05d68845d85682c3f5b30a22c7792f557"],
  ["css/welcome.css", "c2aa2c314622973c2c3ebb5c1bf951355304d7cecccf485aa2f70e077f7e276a"],
  ["licencias.html", "20eeaf174bc62f796abff6a2855b21e60cb06752362e06619cbdbcaccb0ae87a"],
  ["licencias/gotext-LICENSE.txt", "3a64aa4539f34bcf8370feb989228e6bd610e8d0d2991626c86d81ddd779ca31"],
  ["licencias/Apache-2.0.txt", "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"],
  ["licencias/onnxruntime-LICENSE.txt", "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c"],
  ["licencias/onnxruntime-ThirdPartyNotices.txt", "10fc98a2f4d478e981813d594e23d7e31b0430e66501a658c1ecab2a226a4b52"],
  ["licencias/tflite-ThirdPartyNotices.txt", "9a6a5407640a376fdcdc8469a072538565837128c75ab4c67b4996b5e4553b27"],
  ["licencias/CC-BY-3.0.txt", "e6bc9e9c474700b708f568bac9e5a8a9bcb2b1dad53442f5ba449fcb848b8e76"],
  ["licencias/CC-BY-4.0.txt", "9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411"],
  ["licencias/MIT-componentes.txt", "0abaf50e65bdc8be30fc3ba151ad9a806f2196fea168b402f58312766ced2c9e"],
  ["licencias/Pajaritos.txt", "d5b1300b617514cac42766164f66221475333256120dea3c40ae17070c6be4a9"],
  ["licencias/AGPL-3.0.txt", "0d96a4ff68ad6d4b6f1f30f713b18d5184912ba8dd389f86aa7710db079abcb0"],
  ["licencias/CC-BY-NC-4.0.txt", "41003d4a74749c0220e33dd415042164b5a1093ed401f36277234f772d22d3d0"],
  ["licencias/Literata-OFL.txt", "8742963604cd89dc81437811a850018fc03b2bfad686d7422c8235967c87614e"],
  ["lib/coco-ssd-async.min.js", "7629da10416c4937ded80e1cbe605873571b65180a5d0fcb61a7e6ccfde8ed81"],
  ["lib/coco-ssd-async-v2.min.js", "ad066b02f4cda903907763eab18fc7f346a694c2ba3982901c9e970616c450c7"],
  ["lib/ort/ort.wasm-core.min.js", "9f26054b7e08ff6e04a4320232c846c7900a93ecd50ada560281b00bfc4d730c"],
  ["lib/ort/ort-wasm-simd.wasm", "f533b5f21790563d7556c611c3835ac65848ee326da2689aac54ed7d9cc8c6a4"],
  ["lib/ort/ort.wasm.min.js", "90533a3fd7006df7f897c0d63c468996da5c8e430e39964d92ebe586c4996614"],
  ["lib/ort/ort-wasm-simd-threaded.wasm", "86e907409c5a79b7475b6ca690e404fa5c5f5714054a3926f3b0bf40559d7d2e"],
  ["lib/tf.min.js", "300dfae273d20b4046f46a06d735688f03675a807561e9bcb5f664eb2f3d2831"],
  ["manifest.en.json", "1e3a73212819f186d088a29c84474f0b9aa821fb89a332b519fee31dd0b4c50d"],
  ["js/i18n/page-metadata.js", "c8860c379a78e959125580817fb73888e52d8ef50c95e69c95b863df382e546f"],
  ["manifest.ja.json", "25f454b676d8a5a63512184aac7296e02d1314485173d94da8c1e4b8262b6597"],
  ["manifest.pt.json", "8b863d98bc982793d43d21e5ac41d0b558ff028a52f92bd505056cacfa638b02"],
  ["manifest.json", "8d5d6b3b40616ee0da2edb881c81202edab98f96ff8ab3124ab5179d54b4fe3d"],
  ["finder-worker.js", "31c31bec4b0a5778908253fc46276ff8e7349e876d23db99b441f413dab38ab1"],
  ["coco-ssd-worker.js", "d2f75ffa5b03088523d77e4d9daa4ec92bd2a1e2e33639d8dd8766ab70018366"],
  ["motion-worker.js", "c74c7b3cee0734ea2fb74007aca81ac5cb289fd54864be13dc3c3c0e9eafd005"],
  ["models/buscadores.json", "a3b497e27dbd0cae058a25316a71a6baf583ae5b198413e356b267cfa32b919f"],
  ["models/coco/round34/group1-shard1of5", "ae70190d7230b94f190744c9c2ad4aff96d592e6bff0040b28e5d1cab767837f"],
  ["models/coco/round34/group1-shard2of5", "b1de0afb1f40357036a12f62ea9a94cd1e20de9d193af6aced9bef37da6e6edd"],
  ["models/coco/round34/group1-shard3of5", "5af911222747a58be91bade79e7b635d04871755e927ca03ab8f106041e8bc60"],
  ["models/coco/round34/group1-shard4of5", "6fca1c05be378774d5aa36afda01be89087d87af0324de49b4e4a9cb56fdc10f"],
  ["models/coco/round34/group1-shard5of5", "e8b0a19e2be5436da62873faf1033742045e30a1fc122e47f968bec117b2e2c5"],
  ["models/coco/round34/model.json", "3770b2528339b1e3340cb74360e1e40401816b009779aeb8d0cce3a4353ea3a9"],
  ["models/tamanos.json", "b5649258214951d7a373174050384b899b3ab1efe461e7bbf6fa7620b933ec71"],
  ["models/checklist-ar-2022.json", "742e0d7e202da5a22c7e02bd5bab8e9c8a4554b9ff85e6486ab79353fa42a84a"],
  ["img/species/credits.json", "1b1ab987819711a028d11e51272871b1d57c9315d718b15c19a0348e8f2b20e1"],
  ["img/species/10254.webp", "752d6dd13cb0a1103569b4dc5f8dc42a45c2389676f996ae00c997c3a4ca829e"],
  ["img/species/10257.webp", "00082d877f229c7187020257d6d05ff162e21280540fa4ef7aade01cb58a6363"],
  ["img/species/10293.webp", "196a4946b40369b15e017614327d0dc4b4921371efd504bc616cfaf7567d2645"],
  ["img/species/10371.webp", "47d1865dfb732f0a2ef58457b1c5083e0821307c9c12d9b33f570583ca9e2ab0"],
  ["img/species/10670.webp", "153c12620ca426c0503ad2dc9387ec666eb7f7f7bff14cbd5a3162342b1836c4"],
  ["img/species/11275.webp", "9a3715ae0f9daee3de9b7a9ef81e9e46a5071d15b7bca19d1e0f9338510675af"],
  ["img/species/11589.webp", "3908aa48f3d6003bef8544f759030a15923c6f5e620da39f1321ebdb143ba325"],
  ["img/species/11870.webp", "64ca8a8e5c4e6a47dae163206602c978e61cae31a866af36c5c8ff2476dee563"],
  ["img/species/11872.webp", "33ee7ab88a8d96e0c4e681b7e8cd2e9b7c5be6b41e4ede5479274c4dea9ea5b1"],
  ["img/species/11901.webp", "e42b96295c9d659019299b5e788773f293c90f9485416ed89e5a29415d2db963"],
  ["img/species/11936.webp", "affeba7633a6ccfd270ea8daebb96f82b48e89b402d4aa48cfa627e7ba5a0c5a"],
  ["img/species/12710.webp", "c7757d247fa9e2fe96e1de4612f7a74920e5c28a1c66845c0e9962ab4feb0229"],
  ["img/species/12738.webp", "50d5f5e26d8f2dc68dba626e49977cd518fe5ebc8d6ce3bf312f6c64cf264536"],
  ["img/species/12751.webp", "9bfee510c4377fefaca2cb16885b14f176db2de05712be7fdadce1110b589553"],
  ["img/species/12780.webp", "15b22d2571300eb36e46fd5b2046ef3d4b0a56e2564566e583cfcfddf814fa5f"],
  ["img/species/1289360.webp", "e273635812889b39c5a342a68d2adf5681874e71b5857f97c6d78c89594df462"],
  ["img/species/1289601.webp", "c27c67709abc4e33a1474c763a3bf3b8e32bd3dd16b01307bf4747e2f40450f0"],
  ["img/species/13858.webp", "73e19e633151928e02694629e2b46b14c89cebbd7c09349da3771abf7f4291c4"],
  ["img/species/1432781.webp", "4dc29c660390b00cdc54463e172d2e188a1b8c4e2ae1c995d25016fb2c206451"],
  ["img/species/144455.webp", "508ee57422e126d116c86f3aaf3e0f2cc7f138fc9ee8380f237c4e29f63f1ccc"],
  ["img/species/144479.webp", "aef2aa53fb4dc2619e1e8d22c1f3f9ac15b9b31b96d48ce03f120c345ee5e569"],
  ["img/species/144504.webp", "533e9cb7490f1eac315309dd93bc7dc7f2d26ee10627fef80c047ae7366a17ed"],
  ["img/species/145316.webp", "3b3592878d8a50ffbfab9770692966f2dbffc39599065180d1e57cb29e8ab3e4"],
  ["img/species/14850.webp", "9d897d630b3c8716b50fc3431c3236a8c2ac7dbf16512d50e6e7db1f9c1c120f"],
  ["img/species/14878.webp", "eccccde3e44e06e1e64a0de448269e934c8643cd5c9f92da5cbbc540310be7ba"],
  ["img/species/14883.webp", "877ba110c79d361fddf3d4c00f5cf446a4d34f1e8f505552519cbe304a686e51"],
  ["img/species/14885.webp", "70be80e9022ae6bb0dc6f5bb57d80724ca2e233a32c628fed4a45c36b53026eb"],
  ["img/species/1578442.webp", "43d9a7f02bf7777a0fd0835fcbe68b4026d349ba8e2b5efaa61b48b2a1bba1d9"],
  ["img/species/16063.webp", "af0f894baa3ece34d089d5a1f45498d2a98f8cfd358448638095bc747cd6da92"],
  ["img/species/16134.webp", "f75eddd7fe0a6899f2df3dc9f57eb30d5f9ab76445b4b4540ba092e501b733b1"],
  ["img/species/16447.webp", "fe7bc878724163161ac73706f4679dce107c9af62ac2f2ba2430d331959a3f88"],
  ["img/species/16787.webp", "77eb82b8544cf814d354aa1f7afedacf1bcb42a26f4cc7877fc3dae1fa24af08"],
  ["img/species/16793.webp", "a7e6bd44b61edefe181d58f0d25faeee714637334f28eea5ee9ae6efd04527c2"],
  ["img/species/16956.webp", "0ebe26cb8affbfbe3567de5f2d4a44d3427542a267866b4f2057764d0f8e2fe2"],
  ["img/species/17253.webp", "b1b0a30d1513d5fd54ff62f173b5c07d61a609c80d25634e22fdc68311414387"],
  ["img/species/17289.webp", "8d73422daf0a11f3046f4c2c33ddf7c732ec6941b10f30a6d0af088c51810260"],
  ["img/species/17310.webp", "38f2b3b5e072d382c8b34ed57ec3c68b3511f0dab066680bf93ef4f4c90e3ca3"],
  ["img/species/18250.webp", "9f33fcc9e77f2a19e6d2cb79d5706c5ee774753f3773eb0cf2373830786ec1f9"],
  ["img/species/18262.webp", "6dbbfdf877b2a68928fb3687c3ba3df3507fa07d1a444d7b7a3a634c013405d5"],
  ["img/species/19349.webp", "99e08b98c004dff2b82d0f90524413afeddc64ebadbd51dbb9f9506f0806462a"],
  ["img/species/1979.webp", "b774c2174aa4fbaeef55af2fc5fc61688cf0fdad2362926d1ee09b0b427fc746"],
  ["img/species/19975.webp", "fbb6818520073460d81b8a339edbabf5a3bc72f724be4396a17ab0f47610f516"],
  ["img/species/201041.webp", "c2ed879809cef4d10a59bbc13ae8d14f8adacaff25fde78370d5f9f3a2281d5f"],
  ["img/species/201044.webp", "67271f95c05963ef27ef89c414e59503a4eba93e8e15c3effdc2e087197820c4"],
  ["img/species/2669.webp", "d2d71bca6112afeaedffc035842fb488957bbd190b913245be27bbe52cd45fae"],
  ["img/species/3017.webp", "6dbdf26d6267e0eb3a97c59e4fc4ac171d91cddaa1fc20ac7a6c122fea56d987"],
  ["img/species/3102.webp", "78b9c585636d32cc17eba819e8765d40944d5895afde4f95b5e482902e5f5b0f"],
  ["img/species/3105.webp", "fb339874eae7e40954a697a57f7da6451ecab0c7411e75c8f34dc004ce117dc6"],
  ["img/species/3439.webp", "eaa878b0dae7e377ca200deca8514e021ce2a13a42624448786e3592db32212e"],
  ["img/species/3577.webp", "9ce00869be7775bcb55c57bde4df1f9f945f10b0c26c08719005df58d83cfd83"],
  ["img/species/3736.webp", "b55b5e4b85cfe60228219a80fcff8038dcf0dabbc519e0532c0454319d9bcb91"],
  ["img/species/3759.webp", "b20c4aef82254cac05e9805fe22e635f3bc01f72297d400607da98091b507bdd"],
  ["img/species/3812.webp", "babc738a39b25cf7adc5d5e5232ef68da86e5dd0d9b5121301e726dc9785a36a"],
  ["img/species/3893.webp", "530df71c6f49b28b30f4a1cda135ae4de57843c23bc8916b03dfc8790e37766a"],
  ["img/species/4229.webp", "2b56d329655481e53b5063d4d1fc5c1595165c6879e37f214d06821177f1d120"],
  ["img/species/4246.webp", "d21725c94b3063856d2e41635a5d091e3dd533ac0b72267ac3806f11012b41c4"],
  ["img/species/4251.webp", "8d7d0433dcfef69b2329731f15f54836b6fe8ff34df0b28fc31325189eac388e"],
  ["img/species/4258.webp", "4841a434d0278ce0de2448564429fc35d701ec3b6e0c60f95ce5e660a04fa94d"],
  ["img/species/4388.webp", "a91030155913581599c7d6d50370b151107407f0842310b69ca24da2d47fafa0"],
  ["img/species/4580.webp", "91d67d31e1e33a6847efb7b8d4be3060fd27f042833ed8f9c8b1d08e63d9a723"],
  ["img/species/4665.webp", "2795d04b196498c2bba7373addcb6951226fe51479518ac820bd43ded59f507d"],
  ["img/species/4715.webp", "e98f5dde4f9ffebaa108decd43bf79a7dd2eb3b561e5e6fcaf547d807537c65e"],
  ["img/species/4740.webp", "418f5fde6b4df768cd84197712407a0b10b560ac1c78627b6cb489b5ccbf381d"],
  ["img/species/4747.webp", "b1794d27e9eaf6184750a9af4bd2e5a47d0f12d0e6c4a0b5ef51dc45be4f80bd"],
  ["img/species/4756.webp", "9fa088e38efa4fed7a3635778ef425be7203f791ac10816eab952a6d63578a35"],
  ["img/species/4765.webp", "85d68020c3c45ed0d014737453d8ce44435754a7656de76d1bebef90fb7171cd"],
  ["img/species/4836.webp", "336aa5003a3368c04416508a9e5834b2f00989b6c2563ef1ff9c251643fec8b1"],
  ["img/species/486.webp", "700ecb130c8b1aa84c6f36b7314fcb983e01d7e53231222e80d5b9b9d2022dee"],
  ["img/species/4867.webp", "115426e7ead9711b8770a1419107e53ed09b71be08b93dec1083a0cfd1b1c628"],
  ["img/species/488.webp", "400108e2944791287caedb614c41b4d4bf7269e2977b8e6fe914f66209f1f2ef"],
  ["img/species/491.webp", "0ab7faa35daa3b31bd9b005b8be7916386514a61fa7f4e551aeb11aad211fcc2"],
  ["img/species/4940.webp", "76c5ca939162ec50ce35ffd1a6776e0b32c8d4f31cc7f4b2ffc48cdbec451240"],
  ["img/species/4952.webp", "720dac3c8e03942012ed29931532e6ca8adf9f587d399af8c4a828e36f5b0f6d"],
  ["img/species/4981.webp", "f0165d128e17244bd7c09e416ded99a9f3152010c1191ecf2f18635c5fccdb5c"],
  ["img/species/5048.webp", "70954dfd97b390dc867d20bc658e8502327a544ad60aa6a61a6dd4f8cd59f052"],
  ["img/species/5056.webp", "76c738745e81ae09f2036ebb9e59b3c939bd9b27acb0c006e6746782c5d03279"],
  ["img/species/516244.webp", "319068a68540538ace7f51e11e67d47940cd579a5547777755fcf48855367581"],
  ["img/species/5349.webp", "bc457cd3ff8db872741fa64fc2cc7893850d5e0644af293bcaad8d47c1c066c3"],
  ["img/species/5355.webp", "d31e29090bed2d7c4a0d7de9b562de77308997452142bf4b52ca28acb2acc76f"],
  ["img/species/5422.webp", "373d6337b45c64b4c457fe1cde1375d14677b374300e4ef24204ae18470e10a0"],
  ["img/species/558431.webp", "a877920f02ba7a0b6bba26d1001515d16074fb03bb81814eae3bd9f00b5987d1"],
  ["img/species/558435.webp", "4d283a0a99363f1dfa5c0455a99e3b1098d433095d78bfccad881d62e7f3e753"],
  ["img/species/558564.webp", "222962d35c4179f2452e0fb9530d97fb5bcbd6a8504e236cce21e20c05943eb7"],
  ["img/species/5979.webp", "e7c48162767b1149eea866564aa1564cf840f7a144ba929bf0f7716137b04d44"],
  ["img/species/6085.webp", "993aee4cc78baa4e1ce19fead64f8275b120150ed423ff5bd63d859003cf397f"],
  ["img/species/62529.webp", "ec7baf5c3b22e4f19508b0d98139799ac7f27a98e9c63536c2169c977466c4f3"],
  ["img/species/6898.webp", "9e3e86c40c4a82a2f7bcc6c8d58f1d86421961723297ee8c535326dc33fa3d9f"],
  ["img/species/6910.webp", "a342b7ae232c1539efaa3a51b59173c7c681eb5c043de95ace283cbbb72acb4d"],
  ["img/species/6947.webp", "5cc1de95910145bb7883ebd4ea3b5469801382283dd57338962e5069d776a3bc"],
  ["img/species/6951.webp", "668aa658a80bad665c35329013a96ea0abc815547dd94c6c8d2b9a6ee19b7d27"],
  ["img/species/69696.webp", "9a113030c50a1cb4db34711c86f044d4c46b0087f72fe4f34d49cb54cebf93b9"],
  ["img/species/6988.webp", "eb59b60624789426d7cd800f9c59ebb96ca3d4e56b75e16fb5a133222bc5d8a1"],
  ["img/species/7.webp", "e9cb928e25001683933b496abae2c197658a2b2b2afe5dddb9580763c23fa1fb"],
  ["img/species/7077.webp", "f48cbf8a8cb413daf3f67a8ddebba3688b4f57fb49e0d0e3322771b0e7227a77"],
  ["img/species/7117.webp", "6811b213c051f5da56bab341b9aff245612f5fe0581cc8508a20bdf6ec086ccd"],
  ["img/species/7124.webp", "154d1cf5ccae2af52c37d03d5d7ce1d61871220c3308bbe8f05c9a72ee4496ba"],
  ["img/species/7166.webp", "f5a20c77953fa15681296a6f6ae68587fea5f3f20b91e26eaecd43d87d1d88bc"],
  ["img/species/7182.webp", "7481a209a9f83444932739395708fd0a628ee231049581d947507af06dd6542c"],
  ["img/species/7188.webp", "82158aef2c607e23bface7b2bc063c32095d25f8eac92ae79807962703ae4aa0"],
  ["img/species/72472.webp", "b9384bfdb7034126e78fa4b83e1d32c45deeb62be161dc43553bc145773c57bc"],
  ["img/species/72789.webp", "251d082d15f219285eca1841f91fd964a3cab3b4cfbaed284ba9761fa58dd3b8"],
  ["img/species/72954.webp", "60a53356f38c9703d748e18795cf809365bf127d763b2bf73c640a0d83ac8561"],
  ["img/species/72994.webp", "0d7dab3833341a1600388a8d40f06697d73345395b4dcc8f7513a8d79aac79b2"],
  ["img/species/73552.webp", "0c411bc2e20a8025b9638da20d7e6c19c67c0d2ec53ae9da057ddc409c065bba"],
  ["img/species/7509.webp", "52fe92e33663f71215e07e10bf34288a4d54659746e11eaaa08bd1d2286ba04b"],
  ["img/species/793313.webp", "892fa3d83c74cacbb9fb2cf36a9f53b9d0d60bf64b40c9e4020f5297209baf63"],
  ["img/species/8484.webp", "e42d6a8135372d2c0d3ad7c99b7ceb7ce7556e2e11858bdab6bb7c36cd5121ba"],
  ["img/species/8898.webp", "491d1e98e11b01c34fa5964e03ff4d596a6856821d41b2ab3df89980616e4569"],
  ["img/species/9183.webp", "8859b43e235ffda3cf482205634f3edfd182d48d219e3b2dc2fba2f23689569f"],
  ["img/species/9517.webp", "71a1eaf0e4c2b11de123cbd8ea3822ed9b1d5ec3924f61be3c4d52a78b5a5c87"],
  ["img/species/980018.webp", "704c2d4d1f9203189b90790ded62469830946cee2ed2fee4e3e528dfff1f15e9"],
  ["img/species/9847.webp", "8a01f841ac85b15de14388fbebe73ee9c83596ff89884190b57a420ec6c2c630"],
  ["img/species/9850.webp", "3adb2a0a92c6faa7434079a45dd9bc7c24d48119a986f40ad5ad1197ccc4b59e"],
  ["img/species/9864.webp", "485a824d53cc4f5f1abc88aeb2f048ae5bee8d4ff998281e206c46e42bbf3e0b"],
  ["img/species/9869.webp", "9967ab2057f60c6e81aafe54d23962aff1ec4c6410816a912e67b13fd91f18dd"],
  ["js/core/dom.js", "f7d0d365cecfe36e07dc0c925a0b702c2fd17ca72d1445f4bd4647ab008d7ef5"],
  ["js/core/env.js", "f8a9ada9c3d221880f9ab83ed9b3d421aa4d23eb212de4e49a3cfe32f3864e3f"],
  ["js/core/device.js", "68ef6178369d9448ce073bb16bc754e2f576fcf436a89673053d0f91599a8557"],
  ["js/core/timing.js", "a8bc69ecb27647532b8e7fbd6c1b12a666687d99bc72ac2e4db24675f667bd8e"],
  ["js/core/model-turns.js", "1fb77aa2c63ee276d4de9ec7b5ea0c18dfca77406d4ba56fb5b55599b35b9c26"],
  ["js/core/version-name.js", "14aae7fe00a901ef3b331ced056209501f6c74f5a4350bcbb2dd60a5350d1958"],
  ["js/core/version.js", "0fe16289427b629fa776cf349ddae408d460aff694a79f81ba04a662627dc3b1"],
  ["js/core/geometry.js", "73bfce757574a83ca09297c2492851b45b136a482153dd1226866850c20d9dd0"],
  ["js/core/steps.js", "2c0c2db1d1395e065d6e4bc7d73d4bd4210a792060879e57ff5dc0bf0b9faecd"],
  ["js/core/log.js", "501525a89d0a3b9c7f060392b5e31fa97730452ab26541a92954f3f791cb438f"],
  ["js/core/tf-backend.js", "8e0ef384b7b602d4b4f770eec855c16fbadd7fa12cd84ba84fd705f55cba8556"],
  ["js/core/fetch-progress.js", "ce009ef6be347978ec559828ddc1aa865d6cc421adfb98192011a51d891e2e78"],
  ["js/i18n/locale.js", "6d75c344af70fc452e778f796fd312f840c2528c0354edb05d2ceee9aeb416cc"],
  ["js/i18n/i18n.js", "43d503ba425d6be332593f1dd8602327d6fde6da510eb28f37c6e5588e860645"],
  ["js/i18n/format.js", "ed3296205debf7dd68d7fa99af94a2b2bdc476f0715659f9b19a103fe497a70a"],
  ["js/i18n/bird-names.js", "04f139fa0ed28d64252939d42b097f5b341101464f70c444517904a71f4951e8"],
  ["js/i18n/japanese-names.js", "d40752234d70dbfadffdd97dde04e961486359044aa1152cb367ae9dd6a222f7"],
  ["js/i18n/species-names.js", "8d63fce4160a5618128f546b4fa7bc33bd5eb35f56d542a394d37833e4214524"],
  ["js/ui/dialogs.js", "4dfcdb6d4834aed3d3c8fb8a90a25fd1228a89f9bb6fae86466ba2abb3fbc9ab"],
  ["js/ui/tabs.js", "7f395bdf6086af813986583877d7f794dd606cd6215df99ad7b292c8682b6323"],
  ["js/ui/migration-progress.js", "6fb06e9ea4f0713489f1eeb01c47c9eda6b3ce4bc5ec355eed6e39e5c109c974"],
  ["js/ui/status.js", "8b15c6901d9d2ba85dced8256d2d2938875902531b597258101a8c2a35d39da1"],
  ["js/ui/full-screen.js", "c67ff61b1ebd56c44edfde094af49e399aa0ff3d0581700f6cdf1b42b206a374"],
  ["js/ui/name-line.js", "d48623c8c05e41afe6473609aae795cc8b75f454fd33c39cbd2cc50f6d049df3"],
  ["js/storage/data-migration.js", "9e720f5ae269a1a0ed8155c395bf4b8bfeaf4679b57314b5b8c06696e351885a"],
  ["js/storage/local-storage.js", "b0db40e24e0e05fa7cd71a157438d7d568061aa50905c8cfd27e2645086e0f9b"],
  ["js/storage/database.js", "804fa2ff712639b3e06cedbd4f66b972eed376688ee78f53f801b96727585fba"],
  ["js/storage/visit-store.js", "baf6ceba129de1768e1845388eb1a74fe55db5d391bfc8bc09d3c80846e1d2b6"],
  ["js/storage/finder-cache.js", "399d6f93ff61874b801a90b3b0b850a725109c64f40b4b2fa13affe101586881"],
  ["js/protocol/multivista.js", "4634b28eca6484a370fd7fdafaea02cad51f2b696f02fc79cd483e07fef2dbac"],
  ["js/state/activity.js", "5e3d1bb1836b39ccd095f4e4678dccabccde9c8b023c336e08b1d32cd03747d9"],
  ["js/state/settings.js", "664a0017c1e37ce0db84637840c5d1ac87d3b6f2542ef68bcb0724bf28c353d7"],
  ["js/state/tuning-numbers.js", "c48230e810dae6cae165442a68124a8c8d3b3fef8e2665bf7d003228e61917a6"],
  ["js/state/tuning.js", "3c513040cce82f4c7441e4e7b18cfe6f9c14abd646e557092d42fa1ec930eb74"],
  ["js/camera/camera.js", "bfd468156596231d9db85352a4bf5effaf2995d8e1df91b8f48d98b8b02c3b78"],
  ["js/camera/frame.js", "37c6b982ad18a3962d290fc4361f27e1a1c7ce095aa8a6c9506be36193ffa411"],
  ["js/camera/zone.js", "627375f8742a28016205b1db8df3098c0f988c4fb06f7c0ae295ee12beb3d78c"],
  ["js/camera/look-frames.js", "04982cb2ee00536a4c5fb9d786f09364206767944be1bcb94724a11649156931"],
  ["js/camera/rotation-change.js", "8519adea6c8e238553fafc610dbda1b1657fddd0a7e131ccd4d65359b8e22891"],
  ["js/camera/arrival-frame.js", "48d59fd69a0503394a38008b160c32f6e060519312ac63401af887038be3fb33"],
  ["js/motion/frame-reader.js", "0e895d32567a50fa6594ee2d23ff220a93f3ae085aa8767036ba6147554f6434"],
  ["js/motion/motion.js", "ca97c5f3180cc2bf95d369291c990bd3dda089e296ce09ba84c778101665ddbf"],
  ["js/motion/grid.js", "155a70cf1c113de25a8f09718abb4953c014c31497a00eae1c0d18e40fd38496"],
  ["js/motion/background-model.js", "b06f1d0d8ab503e0736a14ecf0f56497b02d5cf1ee02fe70f4477157eb09dc18"],
  ["js/motion/scene-changes.js", "77d87380a0601abe4b2ecc95897d8c248be1865a1af705de846111cd93469dad"],
  ["js/species/species-model.js", "d11faf4f1cc6d805b81f7dcccb6debf814f451e04ade34008f2a337651ba400b"],
  ["js/species/worker-retry.js", "b58c4552157bcd9c746bd0cb6b98eba8b987a62ce44dc54c40f2fcf773463dc3"],
  ["js/species/classify.js", "7230cf5f5dbb04352a6ab59183366d176b3a371e2b70045ab0c8245f40298cc6"],
  ["js/species/distance.js", "15343a40ba109dc7f36dbe6ece43244f2b8b39c0cf840df2923c0ca1fd72ddbb"],
  ["js/species/naming-rule.js", "bde554b4fd1abce0efb7c8aa2c46009010ded550efd71bf6dd8f2a89e2a4dac6"],
  ["js/species/visit-verdict.js", "229b37c0af32b63bea44b026cf626157430e1d278272f1cccab09ad22b227498"],
  ["js/species/checklist.js", "a8bea2f432ea52e697266fe93213670a08c4c9999708408d90349f8fbad6ffb7"],
  ["js/species/commonness.js", "0604637b8a3a3b403e4fa428d28e3e2238718881d32a64109cf8e73ad7ce85b1"],
  ["js/species/reference-photos.js", "3935b0a653b854aeaae58ded4ecfd2a8da30dfc20abf0563ad6f6d6af40e009a"],
  ["js/species/preroll-looks.js", "8fbed87807fd7551d80ec8a71c3fd8bf6230652d1ab827cacc442fcb2d007e63"],
  ["js/finder/built-in-finder.js", "c9d65a1a432bef33a001a46766f161cb6a07da91c6145686b9107017e1cff83a"],
  ["js/finder/stepped-compile.js", "4bfe5f5059f2851fc0110e3cbcc939e011dc2563c8da7da64c7b83cdbcfef293"],
  ["js/finder/onnx-finder.js", "881ec3b78931c4c7ee031aa0cbc9c8d55b3b986f8d7a2d48eb303323fdde89d9"],
  ["js/finder/catalog.js", "e12541639aa3ae18adb75ceb2b3bd772b4ae0abb79c8ffa743575bbf228b7b60"],
  ["js/finder/chosen-finder.js", "2fe58cfa8db6b708432b93ae72f0da1f3f3d928cd20118200e6e28efd5fcb023"],
  ["js/finder/finder.js", "354d4d0a2a7352c6f3acec2c8682665586ee707f2d92854444f98f6567392bec"],
  ["js/finder/photo-finder.js", "e6fce1bcfc2e8b0e45d228942637cea81dd17d1ef90e7eb9c93d6f67e027424d"],
  ["js/privacy/marked-spots.js", "e0d470b5466d3719449c277460d56fdc64dc88d6e65cc9ee92e4bb5168664c11"],
  ["js/privacy/people-guard.js", "fa0975bdd423ffa69cfc7058fce03c368c49b50ab668e163003b7ca05e0010c5"],
  ["js/privacy/guarded-classes.js", "39ae50c99ea7a137bdfe9ad18fb9cdb71b2fb67e99111d8b15040d3c8792a838"],
  ["js/privacy/guarded-sighting.js", "3c5bd16079fa2f639a7faeac8e86e95fbb8cb7c7d0e2a6e863386c148dcd4536"],
  ["js/privacy/fixed-objects.js", "1615f115de4dba3c974784b8860358a35cd2d8a18096ebe21b1c9306832032ef"],
  ["js/detection/look-lock.js", "e5fba4dd2392176b549ba167dbdbf5d6547dd813a6eb2e2fb228f99c542304e8"],
  ["js/detection/bird-track.js", "86aa2a0c95cd46f4d50b2ebc3b2ffaab1cb45030b16d3936f789c977309bd6a1"],
  ["js/detection/never-moved.js", "e0603280d9c0dc4e066c73cf0c3f678a0acc304a640f98df8783d3a1f93839d2"],
  ["js/detection/photo-look.js", "1118fe7c5618391c5ce879a6fbc13cb7f70c15e9247308a5dd9d3e2d86e0cf0c"],
  ["js/identify/photo-reader.js", "416821bda5244f3907438d2690bee7188ced10e17545ca8121c1af87f8791a32"],
  ["js/identify/photo-birds.js", "96872612273729436d4d6bfa1f757ec9bf1193233103099235c22d15aa13dcdc"],
  ["js/identify/photo-view.js", "0f1e6cc90a4c2c72cae8e8abed8b90286722be7c8971fa6aca8fd5a622efd29c"],
  ["js/identify/mark-square.js", "82222e358c9b70f40d6131d9bda6868299998e4f53da47878954b25e76f15a63"],
  ["js/identify/region-look.js", "977cd7f429aac7833ed9dae068e26cf50c34ee65a4cf648313db8c04a7189c36"],
  ["js/detection/visit-tracker.js", "34643570e8807993961c59206830dc16c8b84e9b213f11042fdaa5c6e9f632a2"],
  ["js/detection/still-spots.js", "49be546044393d04aeb99de1e129c2c9454262ed76d67522966f443703f35bd7"],
  ["js/detection/detect.js", "9130ae05a819686503ad0156a0689ce9ac3a071086a313a5821045391f9c810f"],
  ["js/video/mp4.js", "e65e0175d29a9cdfa33e3a958bb97558b46c58486559fc074b15f6a63a7e1d5d"],
  ["js/video/webm.js", "6de7c39126e67fb4426f4bef4779dd05ce70521373ee45c57daf0e6957ce09fe"],
  ["js/video/strip-metadata.js", "006c090647961734a88d321c394312706e397ad53e0c08dc8d0ff1cee468455e"],
  ["js/video-scan/appearance-species.js", "a8707922a7e4d538ec525a3a822518e51e3ab5c8e15ea42679c8d47acac24e51"],
  ["js/video-scan/appearances.js", "8250b6556de39214a05f6a87be1afce0fb9ef6366eee3c3bf9754af5c001aaac"],
  ["js/video-scan/frame-sampler.js", "e2207a00b872ff637d0b06819a1b9c8703817fa025f09edfe1f49b138fb01b1a"],
  ["js/video-scan/look-from-detections.js", "2446b893627144ad4a684b33050c2fd84ac987611187ad120296639b08dde64a"],
  ["js/video-scan/frame-look.js", "d82de3601c5125068f437515038ed223509ba07da8b487678d60f76d69951a66"],
  ["js/video-scan/appearance-photo.js", "d7d0eefe84396115be70457ef67b27fcd0413726d673085d81a0606411b0e00a"],
  ["js/video-scan/scan-runs.js", "a9fa48a436ff9c8b6c12b343d5a457f469eb2d66478883fe80b2f77b3c067a18"],
  ["js/video-scan/scan-step.js", "e1c5bc1692a9ce09a3514dae97fe48b71c4e4798df25ac5ef5da54e6f0a7d054"],
  ["js/video-scan/scan-video.js", "d5a2e42156d6bcc170b088c82232411514fbedf21d83004b81639daa41e1a395"],
  ["js/video-scan/stretch-clip.js", "496ab3864d88903ea906bd51250e6020a398b6c1dcc925357a122e98529b09ee"],
  ["js/video-scan/filmed-at.js", "1b2c7fe844fa2059415dd15a5944a641d883666512db2bb894afebdc8a87381d"],
  ["js/video-scan/visit-from-appearance.js", "c53b3f288713d26e3d134fcd3b44baf259ed14cf2f672065c03d1640369d4cc7"],
  ["js/video-scan/scan-to-visits.js", "0ee99fc95614dcf009d5776f3867785344fbf3654dcffab716e5e400f6e7b0e6"],
  ["js/visits/visit-info.js", "aed1844292bc7cbc528de305c5f9ac916d63babc81f09044e1fb75b9302e29ce"],
  ["js/visits/species-index.js", "762071ae9b6cca003acd96c27648c07663ed3bda42ac946c4ea3a8fa0b0f43bc"],
  ["js/visits/stored-video.js", "f9e89162cbd99fa01639519ee7dc70e88ba17cdd77838751437c7f3014b49ab7"],
  ["js/visits/rotation-repair.js", "30c5f92582195b72d5337ce6a93c39b7f47b151b6731d47482b193dab6c028b8"],
  ["js/visits/history.js", "709a7b992933c2f13f4d2e45408f37991407efee06e9c4aaedd3a3610c5318fd"],
  ["js/export/saved-state.js", "c349ff631222e21035e10b79abdc56e3a084ef3af47ca0b42168c9f6dcd97aa4"],
  ["js/export/share.js", "8446b93b5ab4f7a8c0e8be38621915bd703d1d07a43b6973aee764935f581e79"],
  ["js/export/share-batch.js", "6228fd177615799815baadb23357c777d2b8b7a6eac9d8b7da6fce246406410c"],
  ["js/export/save-folder.js", "940bd0772fe39dd50ddb686e98bd341e815f006c3f8dc211047c87016a972e1b"],
  ["js/visits/unreadable-videos.js", "4d96e54d8797e27d621461dfae71de3aa070543afc1669344f67f88b2958502e"],
  ["js/export/reel-render.js", "9d15180096477f52ff22f7c9c3ea7a056bc6ec201c0768c1cf810343582fe20c"],
  ["js/photos/visit-photos.js", "540b5349b86cd0a144f3ca29967d5aee6deba73c900d36e1abf9da67807ad182"],
  ["js/photos/photo-crop.js", "33fc8b48aedda8fc86a79e4faf70273ca59cbc160b84cfb0a02d6b6fdca142e9"],
  ["js/photos/cover-choice.js", "04dd4f15064f64de6307c91e70ae886219d5bc106d255279fabc4572da71efca"],
  ["js/photos/sharpness.js", "ee3bf031761766752090844fd9cf86ab50db152fcbeb1d31e6c7f114ce38ae47"],
  ["js/photos/video-cover.js", "45e11a639705a21526ad3fda3314f7bac0f1b847557d380ff5b6423c50262cda"],
  ["js/photos/recheck-pacing.js", "95e30da77e4779c95c43d9c31203a7fa76374699d9e5e0812b5a42f5e67d23b6"],
  ["js/photos/photo-recheck.js", "c9f1de0b1292571d3fec847607ab1592cfcb9d1d7a38f07b1bdc9a6cff61ced2"],
  ["js/photos/recheck-species.js", "1f4332f080b273dea7b40610f89fedd3fc5b8a185b299c85a9b1248c1867287c"],
  ["js/recording/bitrate.js", "1c3aef53df53deec33bfb9fbe25d50ffecbf4589440482d3e467a6d41df631be"],
  ["js/recording/freeze-monitor.js", "9e333d1af16ab1fe636241fc75045793c266522fc08acc25a7040bb7ec919267"],
  ["js/recording/look-throttle.js", "d39312533df14ceafc6da317251c0422326681ac1e86e3d0710268d8c3d51496"],
  ["js/recording/light-recording.js", "40e9aad153a772aa12b8fc2325f173ab48bcd462bbe3e4aa4b4c667f181d1527"],
  ["js/recording/frozen-visit.js", "cffab01ccec77bf18104ed9604fcf296b823c60150bcdb51b8076b142ef6757a"],
  ["js/recording/sharp-photos-fallback.js", "b4b586ea1e6d0ce2ff80efffe930b9984fc87c2db1bdd4abb2ca047aadb9a204"],
  ["js/recording/standby-limit.js", "f48d993d74e9760e8da2197d549e2334de0f8616bfccab0aee4fa2c64d2f2c24"],
  ["js/recording/end-check.js", "bb3838c4baedbd66745f2ba37170e1417b711eb48ed81857f07f390681d061e4"],
  ["js/recording/finish-recording.js", "28d2cebceaf24a50b3fed2837d575bcd2271b2f7bc8e1d6d8fb3cae9ec9afdb3"],
  ["js/recording/privacy-review.js", "ebfbb1a7b1a4680fb9dc04b914968a203760629ed9e41f80728f7a396450c179"],
  ["js/recording/recorder.js", "bf04057b21cc1e95cc01b6aca142b784fcdc9f581ca80b648a8372a61b97227e"],
  ["js/recording/recorder-recovery.js", "cb0b513fbf64a772c6b73802166b02c479041d6212cee1a6d1a7b5c1f0560b8d"],
  ["js/recording/segment-policy.js", "03184e395399f67c7b652153b47d1f30d9716043e120a497d7690c99a495b253"],
  ["js/recording/sound-mute.js", "e111b778a64a5d973e0d38b8d791fb1348e388b67684f778f81b0078048f339c"],
  ["js/recording/sound-stream.js", "11e46bd2b766d24fdf10d3c8cce8801d7ddd0498535d72c1bd82dd6f6c512220"],
  ["js/recording/sound-setting.js", "fce80bdf87bcfb7c24ee9f7a6750a4501dc73adc5dc117e4b3763459c5a8add1"],
  ["js/multivista/report.js", "e728c0be016ad8647389d6bc639bb4758f6c0250bdb60bfae0d1e5f8fa732309"],
  ["js/multivista/page-life.js", "bfb0acef53479edc6e218d5b49333bc692dac787b98629428f4084ac7c01aa89"],
  ["js/multivista/live-debug.js", "8fed1822a92abf08849306057463f9bb0322b4ad9b2862cf784cd6eb616a056c"],
  ["js/multivista/pictures.js", "2070ecf49f3535824af933a67a598ce28d6a596521960d7afb31cfe9e7090b31"],
  ["js/multivista/shot-marks.js", "52a0b8287dc05d2b8b138cf49e48b03204b648a0ba024344e66a1eccb9b4a6b3"],
  ["js/multivista/visit-stream.js", "d8af1d72d12b09fc1522646ec9fc362fdcb7e4212554ce0d757a710e407c8b3a"],
  ["js/multivista/uploads.js", "9744f3e843d564b31d2c15b29313ad1d32f553ecd501625fda13456ce9c51d30"],
  ["js/multivista/live-view.js", "933b7392ab63c498ef254150b2e892654c882698ee4142b7c795f16846ed62bc"],
  ["js/multivista/live-encoding.js", "87faa1eaa7e8a3f0f88f4fe777940d9e676e62b4680a3dadaf4fc459939351ae"],
  ["js/multivista/debug-tuning.js", "c0ffb10d3945731bc5757d5d438c0565f696c4c174114c25940b94e69040af0b"],
  ["js/multivista/instructions.js", "b6ab6502474339b660128e405cf89eb05f145a05653b97f0b9359e72636870dc"],
  ["js/multivista/transport/transport.js", "f808a97c2040b3e9e54bb35e5e97f28f7a021bcfcd5167283ad156cdcfb3dbd5"],
  ["js/multivista/transport/frames.js", "11d61de1806ab9fe00e1ae784995416517b518b15e34cf16a6f6f130f709fde0"],
  ["js/multivista/transport/direct-session.js", "6ec110123e7f48b286d2fc9ca76fa7612ce5dae645d34d10cd9bfc23fed061ea"],
  ["js/multivista/transport/direct.js", "f835de031452f3de0915c0028ad3cb9286c31731b14ede0ab574969c1b39ffeb"],
  ["js/multivista/transport/direct-recovery.js", "92bc9c726575344e470d54c02295a8eae1c8035af4a0bc4655db0853c2a2e60c"],
  ["js/ui/qr-format.js", "c91fa1180a96795d22b8a6a46c3c4e453ccf9d7fb233a4cbdd66dc51334bdf11"],
  ["js/ui/qr-grid.js", "3fd3678eb85019b5f34d01405d6f2f2542241341d509a07bbec572b57f66f7e6"],
  ["js/ui/qr-reader.js", "0fdc9d968a4d93c04d572665f0fa78afaad23393c94c46147b795d69dcc26865"],
  ["js/multivista/join-code.js", "fed959111f73fcdcb3920851a25a627dd1d1b8b30868146d1e5b962f3b96074c"],
  ["js/multivista/join-code-scan.js", "7bf4c7e50ef5f8bae7984a80c8decbd477bef1afc79223198c0c13b9e0a366a1"],
  ["js/multivista/qr-scan-camera.js", "c8b954c228fa4b7b85913be82808b70d15a856b3591f8a7963902fd1de5c75ce"],
  ["js/multivista/qr-scan-watch-camera.js", "ba80e38cdc6e7d386bbed62d546b02cd15b4a50872621041d52386b14f433c11"],
  ["js/multivista/qr-scan-feedback.js", "003b47b5e6580b19fc511894483781441b40fba7611d6f04af064082588c6841"],
  ["js/multivista/qr-scan-view.js", "145b5ca54391f46f684783c382fd43e2ea7a771a1d592137d60c1bf5231709d1"],
  ["js/multivista/qr-scan-reader.js", "2c9f2ca4c81d6c12049208d99f5598d1faf62805ea44dcf4a3afd3a8b27a460c"],
  ["js/multivista/qr-scan-session.js", "2daacce4071ce38134b1a97911b53a4daf4e80245c5de1df8728dbb22c2e93d3"],
  ["css/qr-scanner.css", "3055ebd0023ceba44d46e844a2a54315602e9afd012fe3c60bd036347cbb8bc1"],
  ["js/multivista/home-status.js", "6bda67c645f4e65b54a77bfb545e65382721d84b41ce4be2a5223edc8c47cd8c"],
  ["js/ui/qr-svg.js", "7ffaf1bacb37a5f08bf501d43f8250e590eb219b1a5142a89a1d4569e71f90de"],
  ["js/ui/qr-code.js", "4b98639476d1222c730a7d7ac78ab48114964b036b8a8780a536d8b43a23491d"],
  ["js/multivista/computer-page.js", "12d8b0eb5813ba7b2b5fd81c80bd02480f81681266252680796f9f10432e1936"],
  ["js/multivista/direct-home.js", "08151a903b9731a878b711a91107b32b254309a7bc60938c3299faf41479a38b"],
  ["js/multivista/transport/same-origin.js", "403755c70d513a460fe1ee94b8b6394a6290a0a635b2c3e1b2672bb0ce20a5e2"],
  ["js/multivista/direct-link.js", "16c03865a00a6c8c59b94f08ff6255b68d2a4755f36fbb172aca5f3227c6d2b1"],
  ["js/multivista/connection-modes.js", "54cdae2ad8cd96983afb0ae7054052d31f71ee0fe389977139dfa59fdc5fd3cf"],
  ["js/multivista/disconnect.js", "bedc0b1b64d2051c0bd896d8fd84f9e39f65e540904041988b7a4b72fe39d016"],
  ["js/multivista/joining.js", "93e703a53b30ac00b2bdb6a0ff47d1e41b8a711fa6a77f7b1b91f0771808ba8e"],
  ["js/multivista/device-key.js", "abe3c6299176b6055f900473bfacc3a89d00476fe428840f666fcb16c971a10d"],
  ["js/screens/watch-eyes.js", "693a8eb9a2839faa6bf9287381ee8f1df757db5063267a9705b4fc9911faa9b6"],
  ["js/visits/free-space.js", "3f506f923aa96662c7829f4cd8ff2dc9f7a994cb37f2ef663fbd4865fa8c795e"],
  ["js/screens/watch-overlay.js", "c7af1c61d6eeb4356db9fdffe7f198813ff4c24211741015a259f8adf1ea7f7b"],
  ["js/screens/zone-marking.js", "2233cdf8ac440ca1d8c2795f244e8195eb8b4fcf30ee9c6de6803e8ee09a8cea"],
  ["js/watch/finder-duty.js", "fa3cd0ec4176b98dabc29938c1e83914cfb2e71fdeb589d539e728c27cf8eade"],
  ["js/watch/look-signals.js", "8f74d2fe7c84db352ee523fae8efe7a39723e489ceaf51676466e72c90ad1c9d"],
  ["js/watch/look-region.js", "9a492574163bb2de0402e800e482254d02fa294f864e922693174fbc0b53152d"],
  ["js/watch/heat-guard.js", "16d01c2cad61e49ae94c66dc9525c54b13ebcf91641d502af1ca3caec684f0cf"],
  ["js/watch/battery-pause.js", "97b777b8e591b8a6c2053645ad081130d6e5105400817278ccbef37124bfd1d1"],
  ["js/watch/near-miss-check.js", "32c74c47452bcba4db5221dfb3fa15fc21ebad6a7dacc63c3b88e6c36373b9ad"],
  ["js/watch/phone-looks.js", "2e0d8cb6cbf37722fe225ca23975e118fe5ed2444b7e99977b7729d3d6360bee"],
  ["js/watch/camera-changes.js", "a0428ad2199e8a3686f067005dcb67303505084a231cfa91c801e792402a0293"],
  ["js/watch/recording-status.js", "afa8edacb1857d1e5ff7149a0dae2b499008115cd1657fdd0c0a8f9aaa30f3f0"],
  ["js/watch/sharp-photos-off.js", "e92a94170759cea19d5a50d2b76953898a5a676e283d74d9caf5884faab326b1"],
  ["js/watch/camera-recovery.js", "0f9d89eb66ca0ab55e1bf641e80059ecb32e29a7e687d7490bd756943ba21821"],
  ["js/watch/watch-loop.js", "534278289be7813df53b514bcfc08edf63d56e64cab254183fe8f8f9c5d1a240"],
  ["js/watch/watch-numbers.js", "f02399eed0e9fc687ba9d0d06b5d3ffb0c9399cd10a77237bd669a77b4ccad00"],
  ["js/watch/screen-lock.js", "abd2f37dff1ab33c8fe5a0bd59550c4cf4b09dbdad87188501441918f196ec89"],
  ["js/watch/watch-session.js", "0a825b842b59ac90a31e93c5ed42c8691824c03b626e872df9883da36192f1e4"],
  ["js/screens/device-check.js", "0a1ebd860a20af9d23a649c23a77a7b640efbf51d0809eae610f1dfffb8ff75d"],
  ["js/screens/finder-list.js", "9b766562c75343102361b55ed3a7b417e3cbb8817587a220eff660277b05440a"],
  ["js/screens/stats.js", "cc6f5bd97ac652aba53c64b3eda8b40d73d43c00e8acb3996a6b4227a831d8b3"],
  ["js/screens/species-album.js", "eda4f4afa35e8533810e3fa1c986e20f5856d09332b495c59dcde94b84f6db4f"],
  ["js/screens/visit-dialog.js", "9042703f887d15f92bf146fee981289d8da11a76b8dadc492c5023082c266773"],
  ["js/screens/video-controls.js", "d9d055d2a00621c14476978a598b29d9d8ca32757aa608f81e36a8b12ffb7ad9"],
  ["js/track/track-path.js", "699ef6309dbc6457567d112d41889e22bd0060e2d8a2a1a5db06633e4b2e7a2f"],
  ["js/track/track-paint.js", "9fbc309f8dbd8b391732bec3f665cda3741b03eb8e9f9638ed887d257698c0b2"],
  ["js/track/track-marker.js", "d652810ee0d7cf8dcef6f960086b7b6185e8a8bdf0b0f71cd1270ff42d3b9854"],
  ["js/track/visit-looks.js", "1c65e742245fee514786db03ddf259cc3189fa302449904f71a814d45e3f87aa"],
  ["js/screens/visit-track.js", "79dd3540c9cda7914400bf6e8d741c0f5c97743c37f0310f725990771ebbbf9a"],
  ["js/screens/photo-dialog.js", "09cd69b9f227b5fb091543a61d2b5f599462abb18c2ebcdcdeb178580447a55a"],
  ["js/screens/visits-list.js", "5a5ff8e6d561f5314bdbac613b5cff5b0ced70e83bdd09eefdcb238c58c4bec2"],
  ["js/screens/visits-reading.js", "1ddbdb08f31ef0f3d704cb943594e3aafea93a7f120984c0dea629b69925eea4"],
  ["js/screens/species-choice.js", "0bc47d7de1ed87f942e634c8185bc5e18a2e263b287d2c35403b521c9eaab2af"],
  ["js/screens/save-button.js", "9b07dc7120264826f9c5613dbea70b5d12dd7f73fd2753db31f2a340579e012f"],
  ["js/screens/delete-visits.js", "a9881d6c46cd644f0e9ed9880914384be0bd3f22751f5f4fe3a3cc8a53635b13"],
  ["js/screens/settings-screen.js", "719af0d4f186ff7308c8209e6b419b74d774d78543428a1032ad6a4315795063"],
  ["js/screens/reel-dialog.js", "fdd447c361e8eb169cbf59df801ce8d6ab869073ddd21184242f47416c96f268"],
  ["js/screens/identify.js", "076a12626a7bcffa2b058d2b34b0bffe0b38b0e2fb132259c927ca4cff7e9da3"],
  ["js/screens/identify-camera.js", "a7f882bfe863c9b5567f4bdadfb074ddf02d83d17dfbcdedb64603adca5fea91"],
  ["js/screens/species-card.js", "5533a3ec42f46d57809321545faaded1782313ff10947439a0abdff8b74f8343"],
  ["js/screens/bird-marker.js", "d38ccf978f03ed3966312646bc8e40c721dae0cfef29b33e29358849f9e8bc9d"],
  ["js/screens/joining-screen.js", "908e361dee4b179e7de73a8b51db55b1396ab194852b21c0aa0bf8b990fed021"],
  ["js/screens/tour.js", "47fa144c4ee65ddfcca9ca9231862aa29f9508bce8cd5d5918cc785b85348501"],
  ["js/screens/about.js", "bafb05e3a164880a79e381724de5c417093b628a5e301d455322d6f935d6fd5b"],
  ["js/screens/more.js", "bf84290e67cfab95deceb09b2015cab42c05b52be1782b8750676eec9679e9ca"],
  ["js/screens/multivista-ribbon.js", "72a58bbda9effb69d5fd4f58575c30dc1dd62d6ac73813ce2050ed0b3864f932"],
  ["js/screens/brand-logo.js", "82dcbaabac60309cd1846cab4324da2b7034f60e2594f268c84ffa1ca55970d5"],
  ["js/screens/example-photos.js", "d0dfaa4873fb303219e30d39aee2bb32cf4b1e432fc5e96f0160e4e50cf24a53"],
  ["js/screens/example-rotation.js", "ebf5a6765cc27cbe91cbdf9a3c198ee735228889061e7ed21b1f209dc6cb75c1"],
  ["js/screens/welcome.js", "5bcc09e0767610bde5daf840610f9805195c77f57984b9e88c5f534695250d97"],
  ["js/screens/whats-new.js", "ccb39ff2d9aed91e51171be7478183251136e3fe5dabd2ba53c2db504af61721"],
  ["js/shell/worker-registration.js", "24549a6054862dd77e04628bac6859de225f88b3dc53c94ac91fde4315e5d8a4"],
  ["js/shell/install-hint.js", "420e8d31ef26a3564fe7c81ac593cadfd92e0bf16e5d91fa7b8a702193c4fdc3"],
  ["js/screens/language-switch.js", "e6394c339977b412ce53f4945759acfd91abbe3b26c3cce9f1b57cd1c73495a2"],
  ["js/screens/language-menu.js", "acf4abb3d06599d8e8f451122dc9af0b14d435092b87b10e2f5126ef0a346c7c"],
  ["js/shell/update.js", "f047ebc09a680c452bb5ebb2c4d412307286710a501a75ab997877a731c1e051"],
  ["js/species/model-update.js", "619c7b19236473a27f3e961e7be95b35418586a190d992bbcc9380b68598cea7"],
  ["js/species/model-loader.js", "4757c64e3b8c886b0ddeb1f91a1f21234455a1b93ed73abf29e50cce16db2fd4"],
  ["js/watch/watch-species.js", "cb21737f8824985620529ca09eaebc072add194fb5a48f7e3ce507eedd5b9aff"],
  ["js/ui/feature-loader.js", "34e3b8cd3ee873ee9f9aec93c2067e966f6eed0db7d1271a9a933ec50f18cb34"],
  ["js/screens/settings-panel.js", "6712a7eb1609c2462b62442d45225c52738e1388459b96b6008d46bfd56a65cf"],
  ["js/screens/identify-panel.js", "357c151862bf53e5178a44939baad63783a07d7bb0cf5a7267b2416a4c6e091e"],
  ["js/screens/stats-panel.js", "9adf43d5dff102fde4bb7c1f8708fb80c2563cd151eff2afaa8fd3785a04d8b0"],
  ["js/screens/tour-entry.js", "c6042fb6c89191596b68cca5608916e4a273c132b08a92c7334ded0d48e704bc"],
  ["js/screens/theme.js", "ebdfde0fba1725f52135760ac648de24c0facac33a5df8a6f0ee0dcfabc3f7e3"],
  ["js/privacy/mark-blocked-spot.js", "04a65965c1fb95bcc6387b70bcf7f0896cce9fc3892b5a0d6263c9251605b458"],
  ["js/multivista/scan-entry.js", "b67f9609bb92bdd8c92ccfaa32e70c3badc217c0cd01b1b45679ffeac1461494"],
  ["js/main.js", "9cd15302de4ac83870f3cb6fb39c20fc8e5bd8ef5a87ab3af3033ebe11c14a10"],
];
// The original Argentine paths are kept for phones with an existing offline copy.
const ARGENTINA = [
  ["models/birds_ar.LICENSE.txt", "707e6605d000e7838691d97a542c075b2f2d0f7b4aaf67bad282babfb3b20967"],
  ["models/birds_ar.versions.json", "ff30c2719577311710d1da3da8cfdf20f2df40bfdb13e7f3e065b02254b0e93b"],
  ["models/birds_ar.json", "3421d54222583c70a04a5ec79e5b5579a5d62a8bd3687de742632ade036489e2"],
  ["models/birds_ar_v5.onnx", "7423beff54b9993d7bc7e85fad03272821dde36751ef4c57c0c9fed3b7e4ae12"],
];
// The page requests just the regional files for its own country.
const REGIONAL = [
  ["models/bird-species-us.versions.json", "17843568e7060499a4fe1c072f408d24f4518c5165e5f93b1706f3e3b8272664"],
  ["models/bird-species-us.json", "e9f459be9cc4e3d7507cb4351cdd2157bf15f948dd847fb52be6d0efbdfdcd02"],
  ["models/bird-species-us-v7.onnx", "eda42ef6986123791a0de5172b65551ba6697136a323a13e836dfd0aa18bfd83"],
  ["models/bird-species-us.LICENSE.txt", "ad9771e78030f62884e1f967df596f60a6d3341aa787a921c9258214dec88f40"],
  ["models/bird-species-uk.versions.json", "1beb599411cb88d677a34726429bd550f25da402e38c4068d4be992e78b109de"],
  ["models/bird-species-uk.json", "18867a69ebe72c55b56dd3a32c1279255e6549d8413d3b2d10656d06bdfef0ef"],
  ["models/bird-species-uk-v6.onnx", "e7f05f6da34e3af886dd022c4222d49be283d7d3a5f6e2772e07339a6a278f43"],
  ["models/bird-species-uk.LICENSE.txt", "53d3d17a59749e8de4077bdd40d73f30412cbf2bce47b48fbdf9b1fd867eadd7"],
  ["models/bird-species-jp.versions.json", "6fa7b801b9e018bb4479b145da0bb2147254c47bb10a95ffb3dc5ed31ccf0ee7"],
  ["models/bird-species-jp.json", "544a42cdefa37154f43dedfed6b028885b71885f0aa0f0ac5957193e4384920f"],
  ["models/bird-species-jp-v6.onnx", "df7579bdacb3ed88dcbddc4bfa1ca73d84d73c5f4b69517583dcf4ed5060a068"],
  ["models/bird-species-jp.LICENSE.txt", "ede3c22b085d7ddb3a836749af7263f8560402800ca2f2516cfc1513b1413783"],
  ["models/bird-species-eu-nw.versions.json", "f1081dd96a54745d56d2fae03b5659f313af6081727b4d152a089d5a4500dd88"],
  ["models/bird-species-eu-nw.json", "4a3be297126d1e6807323b4ca7450440dd2dba60b03979323b29a466b7723a1f"],
  ["models/bird-species-eu-nw-v5.onnx", "32a6bb9804aabab16c82d8a1121f455291f48e22ebaceefe8721c11c8cdc1037"],
  ["models/bird-species-eu-nw.LICENSE.txt", "c0ed2cba924d8f1be582a34252efdf2f4f35aa605d2b686cbe4137aeb5b95fed"],
  ["models/bird-species-au.versions.json", "db0edd9e6b9e5bd231d687f56252a9831ff0ca1d11b170effa6214acdcb5ff0b"],
  ["models/bird-species-au.json", "8684194cd35dc35856e57f20e2b7da99126d7e37380c33772cb93f10c8abff4d"],
  ["models/bird-species-au-v3.onnx", "5bfa6aa8030c7583e9e8538c7880f0ad2843416c32f593fcca39f4336cf2dfb2"],
  ["models/bird-species-au.LICENSE.txt", "3126ba8d528ee76b675b21a3e0c43e8a665806210b53e5f27d803e33306d03bb"],
  ["models/bird-species-br.versions.json", "ae5870305bfd09eaa3b564385c5138e2360ff4541e7fec3ee663b64d684769c5"],
  ["models/bird-species-br.json", "012832d59a761d479303ddeb1601f89df94498c8950af912637f966770231178"],
  ["models/bird-species-br-v1.onnx", "cd2b68df3bf8a2a9fbf40cf709b5a5db3bc81b73367b97b52c205b91b024ecd8"],
  ["models/bird-species-br.LICENSE.txt", "2569b83f730ec15833b192d7cd0d0cf8bacd7846a84182cf05c94bdbdb1738c4"],
  ["models/bird-species-cn.versions.json", "962b190e3041bf42df181c05f9d1e911c8b6772cccb69636b81acadcfd05b7ac"],
  ["models/bird-species-cn.json", "a158feba222f699f772540490f532039d0085d75376c7ce88a4735a0349e6194"],
  ["models/bird-species-cn-v1.onnx", "41caf05fa3effa647fcca85ae98c1f686032d1e4b45410c99894112c445a96d7"],
  ["models/bird-species-cn.LICENSE.txt", "f45171303617cdf16c2bb1e1e3dd69052f26f803210aa766944c4f29059c9b20"],
  ["models/bird-species-eu-sw.versions.json", "56f89c726c769deb3072fb9611f0805a1bd47a68ac9b3b1a49002540b6259f08"],
  ["models/bird-species-eu-sw.json", "67ce1da83ff83377b812d7ca2c273a91e1a3c8701c11c7a487c00103f9847683"],
  ["models/bird-species-eu-sw-v1.onnx", "4ac0d99665d8e9c7c734eecc0349763675a0f2e77acaf36b4c484ee3c921dc7f"],
  ["models/bird-species-eu-sw.LICENSE.txt", "f3155e1dbd8299389a98cdf6fb52f84c1f584fbbdf62e93c571bdec2a83a8af7"],
];
// Save the world species stack only when the page requests it.
const WORLD = [
  ["js/species/world-model.js", "a13e43b5d90952cf9512a35a02ba51b67042d3004b743241c4e749cb9529e0ef"],
  ["lib/tflite-v2/tf-tflite-single.min.js", "0789464fe2c0e8c5cc6c60622a0daeba936e38113b387491c2f7229ff07e49e8"],
  ["lib/tflite-v2/tflite_web_api_cc.js", "8cc604dabf9398c6bd40fff83ea82485c58822af76afe1c374746fc3b8d35a32"],
  ["lib/tflite-v2/tflite_web_api_cc_simd.js", "76b3483a0407bb8904023127190ca2e337023027a03e2525539c611b6a1152a7"],
  ["lib/tf-tflite.min.js", "2fb09bf069728bf4b63c51c72a3a6bcf415f3732c28e85624a0fd9bb8edabd2e"],
  ["lib/tf-tflite-single.min.js", "0789464fe2c0e8c5cc6c60622a0daeba936e38113b387491c2f7229ff07e49e8"],
  ["lib/tflite_web_api_cc.js", "1669d9540e537fdeeb9926c862b60fcfbd9d3646abfbe3d2b9b291109dffa309"],
  ["lib/tflite_web_api_cc.wasm", "f1eb42f96ae91e5ef34e2f833f011373ca1c40fdc9d4062ec21eb07b886ea54f"],
  ["lib/tflite_web_api_cc_simd.js", "67cc1d6337601ed539d5b162f3b2d7f213c7c5613a21ef6459c738794ff77696"],
  ["lib/tflite_web_api_cc_simd.wasm", "40f49cc2d458ec09bb43db160e9e55f4b3c790a4c1d1fa280f8a61796296cf8e"],
  ["models/aves.json", "9742a25ab895c12fb65383e8b955619507cc003e3b79234dac3d5d0d205d1924"],
  ["models/aves.tflite", "350fcd8cf1df1560060d464595dfed8b174b05792788052896004848d9ad04f9"],
];
// Share unchanged libraries and models across releases to avoid duplicate downloads and stored copies.
const SHARED_CACHE = "pajaritos-files";
// A private cache key, never requested over the network. It holds only the list ID, never a country.
const LAST_LIST = ".selected-species-list";
let writingChoice = Promise.resolve();
const isShared = (path) => /^(lib\/|models\/coco\/|models\/[\w-]+\.(tflite|onnx)$)/.test(path);
// A build's name and the order of two names: a copy of js/core/version-name.js, which a classic worker cannot import
// (tests/unit/version_name.test.mjs keeps the two equal). vN and vN.M (revision M of release N) are the first
// numbering; vMAJOR.MINOR.PATCH, with -rc.N for a release candidate, the second, newer than every name of the first.
const VERSION_NAME = "v\\d+(?:\\.\\d+(?:\\.\\d+(?:-rc\\.\\d+)?)?)?";
// [numbering, three numbers, candidate (Infinity for a final)] of a cache's or a page's build, or null.
const versionOrder = (name) => {
  const build = String(name).replace(/^pajaritos-/, "");
  const semantic = /^v(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/.exec(build);
  if (semantic) return [1, +semantic[1], +semantic[2], +semantic[3], semantic[4] === undefined ? Infinity : +semantic[4]];
  const first = /^v(\d+)(?:\.(\d+))?$/.exec(build);
  return first ? [0, +first[1], +(first[2] ?? 0), 0, Infinity] : null;
};
const compareVersions = (name, other) => {
  const order = versionOrder(name),
    otherOrder = versionOrder(other);
  if (!order || !otherOrder) return (order ? 1 : 0) - (otherOrder ? 1 : 0);
  const index = order.findIndex((value, at) => value !== otherOrder[at]);
  return index < 0 ? 0 : order[index] < otherOrder[index] ? -1 : 1;
};
const isOlder = (name) => compareVersions(name, VERSION) < 0;
const VERSION_CACHE = new RegExp(`^pajaritos-${VERSION_NAME}$`);
const RELEASE_FOLDER = new RegExp(`^${VERSION_NAME}/`);
const isVersionCache = (name) => VERSION_CACHE.test(name);
const versionCaches = () =>
  caches.keys().then((names) => names.filter(isVersionCache).sort((a, b) => compareVersions(b, a)));
const PAGE = "./";
const optionalHashes = new Map([...WORLD, ...ARGENTINA, ...REGIONAL]);
// Only the assembled site has release directories. Directly served apps keep their original layout.
const releasePrefix = VERSION.slice("pajaritos-".length) + "/";
const releaseHashes = new Map([...CORE, ...optionalHashes].filter(([path]) => path.startsWith(releasePrefix)));
const protocolModules = ["lib/msgpack.min.js", "lib/engine-wire.js"];
const isCode = (path) =>
  /^(?:(?:js|locales|css)\/|[\w-]+-worker\.js$|lib\/(?:engine-wire|msgpack\.min)\.js$)/.test(path.replace(RELEASE_FOLDER, ""));
// A missing reply blocks activation, including pages still loading and older pages without this protocol.
const ANSWER_MILLISECONDS = 2000;
// Limit how long a navigation that its host may redirect waits for the network before using the cached page.
const NETWORK_MILLISECONDS = 4000;
// Limit concurrent file checks because hashing holds each complete file in memory.
const FILES_AT_ONCE = 4;
// The worker's folder holds the app's files. The site registers it for the whole origin (scope "/") and serves the
// app's page at that root, so the scope's root is the app's page too; elsewhere the scope is the worker's own folder.
const filesPath = new URL("./", location.href).pathname;
const scopePath = new URL(self.registration.scope).pathname;
// The app's path of an address: "" for its page, null for the site's other pages and files.
const pathOf = (url) => {
  const { pathname } = new URL(url);
  if (pathname === scopePath) return "";
  return pathname.startsWith(filesPath) ? pathname.slice(filesPath.length) : null;
};
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function sha256(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
// Rebuild verified responses without redirect metadata, which browsers reject for cached navigation.
const copyOf = (bytes, response) => new Response(bytes, { status: 200, statusText: "OK", headers: response.headers });
// Require the listed hash regardless of dates, ETags or host caching.
async function fetchChecked(path, hash, cache = "no-store") {
  const pinned = optionalHashes.has(path) || releaseHashes.has(path);
  const options = pinned ? { cache, mode: "same-origin", redirect: "error" } : { cache };
  const response = await fetch(path, options);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  const bytes = await response.arrayBuffer();
  if ((await sha256(bytes)) !== hash) throw new Error(`${path}: not the bytes this version lists`);
  return copyOf(bytes, response);
}
// Reuse a cached app file only when its bytes match the release hash; otherwise fetch verified bytes.
async function saveOwn(cache, held, path, hash, prefixes = []) {
  for (const [index, older] of held.entries()) {
    // An unchanged module can be copied under its new URL only after checking its bytes.
    const key =
      prefixes[index] != null && releaseHashes.has(path) ? prefixes[index] + path.slice(releasePrefix.length) : path;
    const copy = await older.match(key);
    if (!copy) continue;
    // A pre-isolation worker can have identical bytes but lack the headers the new page needs.
    if (path.endsWith("-worker.js") && !copy.headers.has("Cross-Origin-Embedder-Policy")) continue;
    const bytes = await copy.arrayBuffer();
    if ((await sha256(bytes)) === hash) return cache.put(path, copyOf(bytes, copy));
  }
  return cache.put(path, await fetchChecked(path, hash));
}
// Shared asset names are immutable. Reuse current entries by name and verify copied or downloaded bytes.
async function saveShared(shared, path, hash) {
  if (await shared.match(path)) return;
  // The entry script changed directories only. Reuse a verified copy without fetching it a second time.
  if (path === "lib/tflite-v2/tf-tflite-single.min.js") {
    const prior = await shared.match("lib/tf-tflite-single.min.js");
    if (prior) {
      const bytes = await prior.arrayBuffer();
      if ((await sha256(bytes)) === hash) return shared.put(path, copyOf(bytes, prior));
    }
  }
  if ((await caches.keys()).includes("pajaritos-archivos")) {
    const previous = await (await caches.open("pajaritos-archivos")).match(path);
    if (previous && (await sha256(await previous.clone().arrayBuffer())) === hash) {
      await shared.put(path, previous);
      return;
    }
  }
  // The page may have already loaded an immutable asset. An invalid HTTP cache entry must be bypassed.
  const checked = await fetchChecked(path, hash, "force-cache").catch(() => fetchChecked(path, hash));
  await shared.put(path, checked);
}
// Coalesce requests from open pages and model runtimes before saving verified bytes.
const optionalSaves = new Map();
function saveOptionalFile(path, hash) {
  if (optionalSaves.has(path)) return optionalSaves.get(path);
  const pending = (async () => {
    const cache = await caches.open(isShared(path) ? SHARED_CACHE : VERSION);
    const kept = await cache.match(path);
    if (kept) return;
    if (isShared(path)) return saveShared(cache, path, hash);
    const older = await Promise.all(
      (await versionCaches()).filter((name) => name !== VERSION).map((name) => caches.open(name)),
    );
    return saveOwn(cache, older, path, hash);
  })().finally(() => optionalSaves.delete(path));
  optionalSaves.set(path, pending);
  return pending;
}
// Process up to FILES_AT_ONCE items concurrently; the first failure prevents new work from starting.
async function inTurns(items, work) {
  const queue = [...items];
  const takeTurns = async () => {
    while (queue.length) {
      try {
        await work(queue.shift());
      } catch (error) {
        queue.length = 0;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: FILES_AT_ONCE }, takeTurns));
}
// Keep choices in request order even if an earlier transfer takes longer.
function rememberList(base) {
  writingChoice = writingChoice
    .then(async () => {
      const cache = await caches.open(SHARED_CACHE);
      await cache.put(LAST_LIST, new Response(base));
    })
    .catch(() => {
      // If the browser cannot save the preference, the list itself can still be usable.
    });
  return writingChoice;
}

async function selectedPackages(shared, older) {
  const choice = await shared.match(LAST_LIST);
  if (choice) {
    const base = await choice.text();
    if (base === "none") return [];
    const files = base === "world" ? worldFiles() : regionalFiles(base);
    if (files.length) return files;
  }
  // Older releases did not remember a selection. Preserve their saved descriptions on this first upgrade.
  const packages = [...ARGENTINA, ...REGIONAL]
    .filter(([path]) => path.endsWith(".versions.json"))
    .map(([path]) => {
      const base = path.slice("models/".length, -".versions.json".length);
      return ["models/" + base + ".json", regionalFiles(base)];
    });
  packages.push(["models/aves.json", worldFiles()]);
  const files = [];
  for (const [description, entries] of packages) {
    for (const cache of older) {
      if (await cache.match(description)) {
        files.push(...entries);
        break;
      }
    }
  }
  return files;
}
// Verify every release file before saving PAGE as the completion marker.
// A missing file or hash mismatch aborts installation, preserving the previous release for a later retry.
async function saveVersion() {
  const cache = await caches.open(VERSION),
    shared = await caches.open(SHARED_CACHE);
  // Different page bytes require a higher number or revision to avoid replacing an installed release.
  const savedPage = await cache.match(PAGE),
    [, pageHash] = CORE.find(([path]) => path === PAGE);
  if (savedPage && (await sha256(await savedPage.arrayBuffer())) !== pageHash) {
    throw new Error(`${VERSION} is already saved with another page: a release needs a higher number`);
  }
  const others = (await versionCaches()).filter((name) => name !== VERSION);
  const held = [cache, ...(await Promise.all(others.map((name) => caches.open(name))))];
  const older = held.slice(1).filter((_, index) => isOlder(others[index]));
  const files = [...CORE.filter(([path]) => path !== PAGE), ...(await selectedPackages(shared, older))];
  const prefixes = await Promise.all(
    held.map(async (entry, index) => {
      if (!index || !releaseHashes.size) return releasePrefix;
      const prefix = others[index - 1].slice("pajaritos-".length) + "/";
      return (await entry.match(prefix + "js/main.js")) ? prefix : "";
    }),
  );
  const saveFile = ([path, hash]) =>
    isShared(path) ? saveShared(shared, path, hash) : saveOwn(cache, held, path, hash, prefixes);
  await inTurns(files, saveFile);
  await cache.put(PAGE, await cache.match("index.html"));
}
let saving = null,
  whole = null;
const save = () =>
  saving ||
  (saving = saveVersion().finally(() => {
    saving = null;
    whole = null;
  }));
// PAGE is the completion marker for a fully cached release.
const isWhole = () =>
  whole ||
  (whole = caches
    .open(VERSION)
    .then((cache) => cache.match(PAGE))
    .then(Boolean)
    .catch(() => {
      whole = null;
      return false;
    }));
// Activation waits for takeOverIfAllAgree or for all app pages to close.
async function installVersion() {
  try {
    await save();
  } catch (error) {
    // An installing worker does not yet control the pages that need to know why it failed.
    try {
      const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const reason = String(error.message || error).slice(0, 300);
      for (const page of pages.filter(isAppPage)) {
        try {
          page.postMessage({ type: "install-error", version: VERSION, reason });
        } catch {}
      }
    } catch {}
    throw error;
  }
}
self.addEventListener("install", (event) => event.waitUntil(installVersion()));
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Retain the newest complete older release for missing-asset fallback and remove other older caches.
      // Remove redundant shared copies below; leave newer caches intact because they may be installing.
      const olderCaches = (await versionCaches()).filter(isOlder);
      let previous = null;
      for (const name of olderCaches) if (!previous && (await (await caches.open(name)).match(PAGE))) previous = name;
      await Promise.all(olderCaches.filter((name) => name !== previous).map((name) => caches.delete(name)));
      const shared = await caches.open(SHARED_CACHE),
        listed = new Set([...CORE, ...ARGENTINA, ...REGIONAL, ...WORLD].map(([path]) => path));
      // Remove the older page to prevent navigation to a stale or mismatched release.
      if (previous) {
        const cache = await caches.open(previous);
        // An installed legacy page loaded these two modules from the shared cache.
        if (releaseHashes.size && (await cache.match("js/main.js"))) {
          for (const path of protocolModules) {
            const copy = await shared.match(path);
            if (copy) await cache.put(path, copy);
          }
        }
        for (const request of await cache.keys()) {
          const path = pathOf(request.url);
          const redundant = isShared(path) && listed.has(path) && (await shared.match(request));
          const goes = path === "" || path === "index.html" || redundant;
          if (goes) await cache.delete(request);
        }
      }
      listed.add(LAST_LIST);
      // Remove unused shared assets; downloaded finders remain in the separate pajaritos-finders cache.
      for (const request of await shared.keys()) if (!listed.has(pathOf(request.url))) await shared.delete(request);
      await self.clients.claim();
    })(),
  );
});
// Only app pages participate in activation; Multivista, the credits and the site's other pages do not.
const isAppPage = (client) => {
  const url = new URL(client.url);
  const path = url.origin === location.origin ? pathOf(url) : null;
  return path === "" || path === "index.html";
};
function askWhetherBusy(client) {
  return new Promise((resolve) => {
    const channel = new MessageChannel(),
      timer = setTimeout(() => resolve("silent"), ANSWER_MILLISECONDS);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data && event.data.busy === false ? "idle" : "busy");
    };
    client.postMessage({ type: "may-update?", version: VERSION }, [channel.port2]);
  });
}
// Every open app page must report idle before activation so one window cannot interrupt another's watch.
// A busy page or missing reply blocks activation for all pages.
async function takeOverIfAllAgree() {
  const pages = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter(isAppPage);
  const answers = await Promise.all(pages.map(askWhetherBusy));
  const refusal = answers.find((answer) => answer !== "idle");
  if (refusal) return { type: "refused", reason: refusal };
  await self.skipWaiting();
  return { type: "activating" };
}
// A client can select only an existing region. It cannot supply an arbitrary URL or hash.
function regionalFiles(base) {
  if (typeof base !== "string") return [];
  const prefix = "models/" + base;
  if (!optionalHashes.has(prefix + ".versions.json")) return [];
  return [...ARGENTINA, ...REGIONAL].filter(
    ([path]) => path.startsWith(prefix + ".") || path.startsWith(prefix + (base === "birds_ar" ? "_v" : "-v")),
  );
}
// Older pages may still request their scripts by URL. New installations only need the current ones.
const previousWorldScripts = new Set([
  "lib/tf-tflite.min.js",
  "lib/tf-tflite-single.min.js",
  "lib/tflite_web_api_cc.js",
  "lib/tflite_web_api_cc_simd.js",
]);
function worldFiles() {
  return WORLD.filter(([path]) => !previousWorldScripts.has(path));
}

async function saveList(files) {
  await inTurns(files, async ([path, hash]) => {
    try {
      await saveOptionalFile(path, hash);
    } catch (error) {
      // A missing notice can be retried on reconnection without reporting that the classifier is unavailable.
      if (!path.endsWith(".LICENSE.txt")) throw error;
    }
  });
}
self.addEventListener("message", (event) => {
  const message = event.data || {};
  const reply = (answer) => (event.ports[0] || event.source).postMessage({ ...answer, version: VERSION });
  if (message.type === "version?") {
    event.waitUntil(isWhole().then((isSaved) => reply({ type: "version", whole: isSaved })));
  } else if (message.type === "activate-update") {
    event.waitUntil(takeOverIfAllAgree().then(reply));
  } else if (
    ["cache-region", "cache-world-species", "no-species-list"].includes(message.type) &&
    event.source?.url &&
    isAppPage(event.source)
  ) {
    if (message.type === "no-species-list") {
      event.waitUntil(rememberList("none"));
      return;
    }
    const files = message.type === "cache-region" ? regionalFiles(message.base) : worldFiles();
    if (!files.length) return;
    const choice = message.type === "cache-region" ? message.base : "world";
    event.waitUntil(
      rememberList(choice)
        .then(() => saveList(files))
        .then(
          () => event.ports?.[0]?.postMessage(true),
          () => event.ports?.[0]?.postMessage(false),
        ),
    );
  }
});
// Serve the cached page while checking the network for a newer release.
// Preserve navigation redirects so Multivista can route an installed app from / to /?diag.
async function lookForAnotherVersion(response) {
  if (!response.ok || response.type !== "basic") return;
  const version = ((await response.text()).match(new RegExp(`<html\\b[^>]*\\sdata-version="(${VERSION_NAME})"`)) || [])[1];
  if (`pajaritos-${version}` !== VERSION) await self.registration.update();
}
// Only a host that serves the app's own folder at its root redirects the page: Multivista sends / to /?diag. The site
// answers its root with the page itself, and once the address carries diag no redirect can come, so the saved page
// answers without waiting for the network.
const mayBeRedirected = (url) => filesPath === "/" && !new URL(url).searchParams.has("diag");
async function openPage(event) {
  // Storage can become unavailable after the worker has already checked its completion marker.
  const saved = await caches.open(VERSION).then((cache) => cache.match(PAGE)).catch(() => null);
  if (!saved) return fetch(event.request, { cache: "no-store" });
  // The update probe needs the host's current page even when its modification date went backwards.
  const fromNetwork = fetch(event.request, { cache: "no-store" });
  event.waitUntil(fromNetwork.then(lookForAnotherVersion).catch(() => {}));
  if (!mayBeRedirected(event.request.url)) return saved;
  const first = await Promise.race([fromNetwork.catch(() => null), pause(NETWORK_MILLISECONDS)]);
  return first && first.type === "opaqueredirect" ? first : saved || fromNetwork;
}
// Older cached assets provide a fallback when the network no longer serves them.
async function previousCopy(request) {
  try {
    const previous = (await versionCaches()).find(isOlder);
    if (previous) return await (await caches.open(previous)).match(request);
  } catch {
    // Treat an unreadable cache as a miss. The caller still rejects unversioned module URLs.
  }
}
// A page can open a lazy screen between controllerchange and its next navigation.
// Never redirect a module to another release or substitute a new module at a legacy URL.
async function otherReleaseCode(request, path) {
  const saved = await previousCopy(request);
  if (saved) return saved;
  if (!RELEASE_FOLDER.test(path)) return Response.error();
  return fetch(request, { redirect: "error" });
}
async function answer(event, path) {
  const request = event.request;
  const code = releaseHashes.size && isCode(path);
  if (code && !path.startsWith(releasePrefix)) return otherReleaseCode(request, path);
  if (code && (!releaseHashes.has(path) || new URL(request.url).search)) return Response.error();
  if (!(await isWhole())) {
    // Use the network while an incomplete release is saved again.
    event.waitUntil(save().catch(() => {}));
    return code ? fetchChecked(path, releaseHashes.get(path)) : fetch(request);
  }
  if (request.mode === "navigate" && (path === "" || path === "index.html")) return openPage(event);
  // A readable completion marker does not guarantee later reads. The shared cache may still work offline.
  let cache;
  try {
    cache = await caches.open(VERSION);
    const kept = (await cache.match(request)) || (request.mode === "navigate" && (await cache.match(path + ".html")));
    if (kept) return kept;
  } catch {
    cache = null;
  }
  if (isShared(path)) {
    try {
      const shared = await (await caches.open(SHARED_CACHE)).match(request);
      if (shared) return shared;
    } catch {
      cache = null;
    }
  }
  if (!cache) {
    const hash = releaseHashes.get(path) || optionalHashes.get(path);
    return hash && !new URL(request.url).search ? fetchChecked(path, hash) : fetch(request);
  }
  if (optionalHashes.has(path) && !new URL(request.url).search) {
    try {
      await saveOptionalFile(path, optionalHashes.get(path));
      return await (isShared(path) ? await caches.open(SHARED_CACHE) : cache).match(path);
    } catch (error) {
      return Response.error();
    }
  }
  if (code) {
    // Restore an evicted module for the next offline launch. A storage failure must not hide verified bytes.
    const checked = await fetchChecked(path, releaseHashes.get(path));
    event.waitUntil(cache.put(path, checked.clone()).catch(() => {}));
    return checked;
  }
  // Fetch uncached resources without storing them; use the older release for missing files or network failures.
  try {
    const response = await fetch(request);
    return response.status === 404 ? (await previousCopy(request)) || response : response;
  } catch (error) {
    return (await previousCopy(request)) || Response.error();
  }
}
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  const path = pathOf(request.url);
  // The site's other pages and files (the presentation, the downloads, the sign-up), underscore-prefixed Multivista
  // endpoints and sw.js always use the network. The page manages downloaded finders separately in pajaritos-finders.
  if (
    path === null ||
    path.startsWith("_") ||
    path === "flags.json" ||
    path === "sw.js" ||
    path.startsWith("models/buscador/")
  )
    return;
  // Only a live model check bypasses the installed release. Ordinary startup keeps its verified offline copy.
  if (
    request.cache === "no-cache" &&
    /^models\/(?:birds_ar|bird-species-[a-z-]+)(?:(?:\.versions)?\.json|[-_]v[0-9]+\.onnx)$/.test(path)
  )
    return;
  event.respondWith(answer(event, path));
});
