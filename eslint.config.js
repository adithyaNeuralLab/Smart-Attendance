const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  {
    ignores: [
      'node_modules/**',
      '.mongo_data/**',
      'backups/**',
      'uploads/**',
      'installer/**',
      'scripts/**'
    ]
  },
  js.configs.recommended,
  {
    files: ['server/**/*.js', 'tests/**/*.js', 'eslint.config.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.node
      }
    },
    rules: {
      'no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrors: 'none'
        }
      ],
      'no-useless-assignment': 'warn',
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-console': 'off',
      eqeqeq: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'warn'
    }
  },
  {
    files: ['client/js/core/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        Chart: 'readonly'
      }
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-useless-assignment': 'warn',
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-undef': 'warn',
      eqeqeq: ['warn', 'always']
    }
  },
  {
    files: ['client/js/pages/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        Chart: 'readonly',
        apiFetch: 'readonly',
        getToken: 'readonly',
        setToken: 'readonly',
        removeToken: 'readonly',
        getUser: 'readonly',
        setUser: 'readonly',
        removeUser: 'readonly',
        escapeHTML: 'readonly',
        formatDate: 'readonly',
        getInitials: 'readonly',
        debounce: 'readonly',
        getPercentageClass: 'readonly',
        getStatusBadge: 'readonly',
        showToast: 'readonly',
        openDialog: 'readonly',
        closeDialog: 'readonly',
        confirmDialog: 'readonly',
        initNav: 'readonly',
        requireAuth: 'readonly',
        populateUserProfile: 'readonly',
        logoutUser: 'readonly',
        initTheme: 'readonly',
        toggleTheme: 'readonly',
        offlineSync: 'readonly',
        realtimeClient: 'readonly',
        DeviceBinding: 'readonly',
        OnDeviceFaceEngine: 'readonly',
        bindForgotPasswordTrigger: 'readonly',
        promptTwoFactorChallenge: 'readonly'
      }
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-useless-assignment': 'warn',
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-undef': 'warn',
      eqeqeq: ['warn', 'always']
    }
  }
];
