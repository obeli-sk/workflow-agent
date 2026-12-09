{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    obelisk = {
      url = "github:obeli-sk/obelisk/v0.43.0-rc.23";
      inputs = {
        nixpkgs.follows = "nixpkgs";
        flake-utils.follows = "flake-utils";
      };
    };
    # `obelisknet-local serve` provides the cloud integrations locally: the session
    # database, the LLM integration and the browser service (`just serve`, e2e).
    obelisknet-local = {
      url = "github:obeli-sk/obelisknet-local";
      inputs = {
        nixpkgs.follows = "nixpkgs";
        flake-utils.follows = "flake-utils";
        obelisk.follows = "obelisk";
      };
    };
  };
  outputs = { self, nixpkgs, flake-utils, obelisk, obelisknet-local }:
    flake-utils.lib.eachDefaultSystem
      (system:
        let
          pkgs = import nixpkgs {
            inherit system;
          };
          screenshotFonts = pkgs.makeFontsConf {
            fontDirectories = [ pkgs.dejavu_fonts ];
          };
          commonDeps = with pkgs; [
            just
            gh # for scripts/sync-branch-protection.sh
            jq
            yq-go # for scripts/sync-branch-protection.sh
            ripgrep # for test/e2e-lib.sh
          ];
          withObelisk = commonDeps ++ [ obelisk.packages.${system}.default ]
            ++ pkgs.lib.optional (obelisknet-local.packages ? ${system})
              obelisknet-local.packages.${system}.default;
        in
        {
          devShells.noObelisk = pkgs.mkShell {
            nativeBuildInputs = commonDeps;
          };
          devShells.default = pkgs.mkShell {
            nativeBuildInputs = withObelisk ++ [
              pkgs.nodejs # for e2e test JSON handling
            ];
          };
          devShells.screenshots = pkgs.mkShell {
            packages = with pkgs; [
              nodejs
              playwright-test
            ];
            shellHook = ''
              export NODE_PATH=${pkgs.playwright-test}/lib/node_modules''${NODE_PATH:+:$NODE_PATH}
              export PLAYWRIGHT_BROWSERS_PATH=${pkgs.playwright-driver.browsers}
              export FONTCONFIG_FILE=${screenshotFonts}
            '';
          };
        }
      );
}
