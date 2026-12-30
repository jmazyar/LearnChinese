package io.github.jmazyar.learnchinese

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge

// Android entry point: the app's container is created once in LearnChineseApp (AndroidPlatform.kt).

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val container = (application as LearnChineseApp).container
        setContent { App(container) }
    }
}
