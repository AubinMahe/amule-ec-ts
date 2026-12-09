import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import commentLength from "eslint-plugin-comment-length";
import jsdoc from "eslint-plugin-jsdoc";
import sonarjs from "eslint-plugin-sonarjs";
import globals from "globals";
import ts from "typescript-eslint";

const namingConvention = [
   "error",
   { selector: "default", format: ["camelCase"], leadingUnderscore: "allow" },
   { selector: "import", format: ["camelCase", "PascalCase"] },
   { selector: "variable", format: ["camelCase", "UPPER_CASE", "PascalCase"], leadingUnderscore: "allow" },
   { selector: "classProperty", modifiers: ["static", "readonly"], format: ["camelCase", "UPPER_CASE"] },
   { selector: "classProperty", format: ["camelCase"], leadingUnderscore: "allow" },
   { selector: "typeLike", format: ["PascalCase"] },
   { selector: "enumMember", format: ["PascalCase", "UPPER_CASE"] },
   { selector: "objectLiteralProperty", format: null },
   { selector: "typeProperty", format: null },
];

const commonRules = {
   "sonarjs/no-commented-code": "off",
   "sonarjs/constructor-for-side-effects": "off",
   curly: ["error", "all"],
   "comment-length/limit-single-line-comments": ["error", { maxLength: 100 }],
   "comment-length/limit-multi-line-comments": ["error", { maxLength: 100 }],
   "jsdoc/multiline-blocks": ["error", { noSingleLineBlocks: true }],
   "@typescript-eslint/explicit-function-return-type": "error",
   "@typescript-eslint/restrict-template-expressions": [
      "error",
      {
         allowNumber: true,
         allowBoolean: true,
         allowAny: true,
         allowNullish: true,
      },
   ],
   "@typescript-eslint/naming-convention": namingConvention,
   "@typescript-eslint/consistent-type-imports": [
      "error",
      {
         prefer: "type-imports",
         fixStyle: "separate-type-imports",
      },
   ],
   "@typescript-eslint/consistent-type-exports": [
      "error",
      {
         fixMixedExportsWithInlineTypeSpecifier: true,
      },
   ],
   "@typescript-eslint/no-import-type-side-effects": "error",
   // Binary EC wire values decoded from packet buffers are legitimately assigned to numeric enums.
   "@typescript-eslint/no-unsafe-enum-assignment": "off",
   "@typescript-eslint/no-unsafe-class-instance-assignment": "off",
};

export default defineConfig(
   {
      ignores: [
         "**/.tsbuild/**",
         "**/dist/**",
         "**/dist-tests/**",
         "**/coverage/**",
         "**/node_modules/**",
         "scripts/**",
         "*.config.js",
      ],
   },
   js.configs.recommended,
   sonarjs.configs.recommended,
   {
      languageOptions: {
         ecmaVersion: "latest",
         sourceType: "module",
         globals: {
            ...globals.node,
         },
      },
   },
   {
      plugins: { jsdoc, "comment-length": commentLength },
   },
   {
      files: ["**/*.ts"],
      extends: [...ts.configs.strictTypeChecked, ...ts.configs.stylisticTypeChecked],
      languageOptions: {
         parser: ts.parser,
         parserOptions: {
            projectService: true,
            tsconfigRootDir: import.meta.dirname,
         },
      },
      rules: commonRules,
   },
   {
      files: ["**/index.ts"],
      rules: {
         "@typescript-eslint/consistent-type-exports": "off",
      },
   },
   {
      files: ["./tests/**/*.ts"],
      rules: {
         "@typescript-eslint/no-floating-promises": "off",
         "@typescript-eslint/no-unnecessary-condition": "off",
      },
   },
);
