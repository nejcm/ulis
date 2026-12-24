module.exports = {
  printWidth: 100,
  tabWidth: 2,
  useTabs: false,
  semi: true,
  singleQuote: true,
  quoteProps: "as-needed",

  jsxSingleQuote: false,
  jsxBracketSameLine: false,

  trailingComma: "es5",

  bracketSpacing: true,
  arrowParens: "always",

  endOfLine: "lf",

  embeddedLanguageFormatting: "auto",

  htmlWhitespaceSensitivity: "css",

  proseWrap: "preserve",

  vueIndentScriptAndStyle: false,

  overrides: [
    {
      files: "*.md",
      options: {
        printWidth: 80,
        proseWrap: "always",
      },
    },
    {
      files: "*.json",
      options: {
        printWidth: 120,
        tabWidth: 2,
      },
    },
    {
      files: "*.yml",
      options: {
        tabWidth: 2,
        singleQuote: false,
      },
    },
    {
      files: "*.css",
      options: {
        singleQuote: false,
      },
    },
  ],
};
