pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    // The Kotlin/Wasm build downloads Node.js, Yarn and Binaryen through Ivy repositories that its
    // setup tasks add to the project while they run, which FAIL_ON_PROJECT_REPOS rejects. With
    // PREFER_SETTINGS those project repositories are ignored and the same downloads come from the
    // repositories declared below (each limited to its one module, with the plugin's own URLs and
    // file patterns), so every repository is still declared here.
    repositoriesMode.set(RepositoriesMode.PREFER_SETTINGS)
    repositories {
        google()
        mavenCentral()
        exclusiveContent {
            forRepository {
                ivy {
                    name = "Node.js distributions"
                    setUrl("https://nodejs.org/dist")
                    patternLayout { artifact("v[revision]/[artifact](-v[revision]-[classifier]).[ext]") }
                    metadataSources { artifact() }
                }
            }
            filter { includeModule("org.nodejs", "node") }
        }
        exclusiveContent {
            forRepository {
                ivy {
                    name = "Yarn distributions"
                    setUrl("https://github.com/yarnpkg/yarn/releases/download")
                    patternLayout { artifact("v[revision]/[artifact](-v[revision]).[ext]") }
                    metadataSources { artifact() }
                }
            }
            filter { includeModule("com.yarnpkg", "yarn") }
        }
        exclusiveContent {
            forRepository {
                ivy {
                    name = "Binaryen distributions"
                    setUrl("https://github.com/WebAssembly/binaryen/releases/download")
                    patternLayout { artifact("version_[revision]/binaryen-version_[revision]-[classifier].[ext]") }
                    metadataSources { artifact() }
                }
            }
            filter { includeModule("com.github.webassembly", "binaryen") }
        }
    }
}

rootProject.name = "LearnChinese"
include(":app")
