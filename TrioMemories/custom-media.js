window.TRIO_EXTRA = {
  trioPics: [],
  cupcakePics: [],
  sunnyPuttiPics: [],
  sunnyCupcakePics: []
};
if (window.TRIO_DATA) {
  window.TRIO_DATA.trioPics = window.TRIO_DATA.trioPics.concat(window.TRIO_EXTRA.trioPics);
  window.TRIO_DATA.cupcakePics = window.TRIO_DATA.cupcakePics.concat(window.TRIO_EXTRA.cupcakePics);
  window.TRIO_DATA.sunnyPuttiPics = window.TRIO_DATA.sunnyPuttiPics.concat(window.TRIO_EXTRA.sunnyPuttiPics);
  window.TRIO_DATA.sunnyCupcakePics = window.TRIO_DATA.sunnyCupcakePics.concat(window.TRIO_EXTRA.sunnyCupcakePics);
}