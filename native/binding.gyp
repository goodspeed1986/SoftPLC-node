{
  "targets": [{
    "target_name": "plc_runtime",
    "sources": [
      "plc_runtime.cc",
      "plc_shm.cc",
      "plc_scan.cc",
      "plc_loader.cc"
    ],
    "include_dirs": ["<!(node -p \"require('node-addon-api').include_dir\")"],
    "defines": ["NAPI_DISABLE_CPP_EXCEPTIONS"],
    "cflags!": ["-fno-exceptions"],
    "cflags_cc!": ["-fno-exceptions"],
    "conditions": [
      ["OS=='linux'", {
        "cflags_cc": ["-std=c++17", "-O2", "-pthread", "-Wl,-z,now"],
        "ldflags": ["-pthread"]
      }],
      ["OS=='mac'", {
        "cflags_cc": ["-std=c++17", "-O2"],
        "xcode_settings": {
          "CLANG_CXX_LANGUAGE_STANDARD": "c++17",
          "MACOSX_DEPLOYMENT_TARGET": "11.0"
        }
      }],
      ["OS=='win'", {
        "msvs_settings": {
          "VCCLCompilerTool": {
            "AdditionalOptions": ["/std:c++17"]
          }
        }
      }]
    ]
  }]
}