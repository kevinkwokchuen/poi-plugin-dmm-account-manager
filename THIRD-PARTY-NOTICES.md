# Third-Party Notices

DMM Account Manager incorporates and acknowledges the following open-source projects.

## Auto Login

- **Author:** Qi Zhu (zqigolden)
- **Project:** [poi-plugin-auto-login](https://github.com/zqigolden/poi-plugin-auto-login)
- **License:** MIT

DMM Account Manager is derived from the original Auto Login plugin. Its functionality has been substantially extended to include encrypted credential storage, multiple account management, session-only mode, and an updated user interface.

Original authorship and applicable licensing terms are retained.

## DMM Region Redirect

- **Maintainer:** JKessvinJ
- **Project:** [poi-plugin-dmm-region-redirect](https://github.com/kevinkwokchuen/poi-plugin-dmm-region-redirect)
- **Bundled recovery libraries:** v1.2.0 (based on v1.1.1 with a targeted recovery correction)
- **License:** MIT

DMM Account Manager incorporates the Region Redirect library with an integration layer for plugin lifecycle management and compatibility.

The original license is included in [region-redirect/LICENSE](region-redirect/LICENSE).

DMM Region Redirect is also available as a standalone plugin.

## DMM Account

- **Author:** 泉浅漪
- **Project:** [poi-plugin-dmm-account](https://www.npmjs.com/package/poi-plugin-dmm-account)
- **Referenced version:** v1.0.2
- **License:** MIT

DMM Account was reviewed as a reference during the design of the account management interface and functionality. It is not bundled as a dependency of DMM Account Manager.

The original license notice is retained below.

### DMM Account license

MIT License

Copyright (c) 2026 泉浅漪

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Host libraries

DMM Account Manager uses libraries and APIs provided by poi and its application environment, including React, React DOM, react-i18next, Blueprint, Electron, and CSON (for read-only configuration verification).

These components remain subject to their respective licenses.

## Acknowledgements

Development was assisted by ChatGPT.
