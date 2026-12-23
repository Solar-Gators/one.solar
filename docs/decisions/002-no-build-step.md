# 2. No build step

*From the start*

**Why:** A student should be able to open a file, change it and see the result, without learning a toolchain that may be abandoned in two years.

**What it means**
- Plain ES modules, HTML and CSS. No framework, bundler or compiler for the site itself.
- Libraries come from a CDN with an exact version, or as one file in `shared/vendor/`.
- Node is only for tests and tools.
