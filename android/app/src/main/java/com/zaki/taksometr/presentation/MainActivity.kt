package com.zaki.taksometr.presentation

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.navigation.compose.rememberNavController
import androidx.navigation.compose.currentBackStackEntryAsState
import com.zaki.taksometr.domain.repository.AuthRepository
import com.zaki.taksometr.domain.model.UserRole
import com.zaki.taksometr.presentation.navigation.NavGraph
import com.zaki.taksometr.presentation.navigation.Screen
import com.zaki.taksometr.presentation.theme.ZaKiTaksometrTheme
import com.zaki.taksometr.presentation.version.AppVersionViewModel
import com.zaki.taksometr.presentation.version.UpdateRequiredScreen
import com.zaki.taksometr.util.Constants
import com.zaki.taksometr.util.BalanceNotification
import com.zaki.taksometr.util.LocalizationManager
import dagger.hilt.android.AndroidEntryPoint
import java.util.Locale
import javax.inject.Inject
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import com.google.firebase.messaging.FirebaseMessaging

@AndroidEntryPoint
class MainActivity : ComponentActivity() {

    @Inject lateinit var authRepository: AuthRepository

    private val appVersionViewModel: AppVersionViewModel by viewModels()
    private val topUpRequested = mutableStateOf(false)
    private val requestedChat = mutableStateOf<String?>(null)

    private fun handleBalanceIntent(intent: Intent?) {
        val savedCourier = authRepository.getSavedUserId()
        if ((intent?.action == com.zaki.taksometr.util.ChatNotification.ACTION || intent?.getStringExtra("type") == "COURIER_CHAT") &&
            savedCourier != null && (intent?.getStringExtra("chatCourierId") ?: intent?.getStringExtra("courierId")) == savedCourier) {
            requestedChat.value = intent.getStringExtra("chatId")
            intent.action = null
            intent.removeExtra("type")
            intent.removeExtra("chatId")
            intent.removeExtra("chatCourierId")
            intent.removeExtra("courierId")
        }
        if (intent?.action == BalanceNotification.ACTION_TOP_UP &&
            intent.getStringExtra(BalanceNotification.EXTRA_COURIER_ID) == authRepository.getSavedUserId()) {
            topUpRequested.value = true
            intent.action = null
            intent.removeExtra(BalanceNotification.EXTRA_COURIER_ID)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleBalanceIntent(intent)
    }

    override fun attachBaseContext(newBase: Context) {
        val prefs = newBase.getSharedPreferences(Constants.PREFS_NAME, MODE_PRIVATE)
        val language = LocalizationManager.getCurrentLanguage(prefs)
        val locale = when (language) {
            LocalizationManager.Language.TAJIK -> Locale("tg")
            LocalizationManager.Language.RUSSIAN -> Locale("ru")
            LocalizationManager.Language.ENGLISH -> Locale("en")
        }
        
        Locale.setDefault(locale)
        val config = Configuration(newBase.resources.configuration)
        config.setLocale(locale)
        val context = newBase.createConfigurationContext(config)
        super.attachBaseContext(context)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        handleBalanceIntent(intent)

        setContent {
            LaunchedEffect(Unit) {
                var registeredCourier: String? = null
                authRepository.getCurrentUser().collect { user ->
                    if (user?.lowBalanceNotificationActive != true) BalanceNotification.clear(this@MainActivity)
                    if (user == null) registeredCourier = null
                    if (user?.role == UserRole.COURIER && user.id != registeredCourier) {
                        try {
                            val token = FirebaseMessaging.getInstance().token.await()
                            if (authRepository.getSavedUserId() == user.id) {
                                authRepository.updateFcmToken(token)
                                registeredCourier = user.id
                            }
                        } catch (e: Exception) { if (e is CancellationException) throw e }
                    }
                }
            }
            val prefs = getSharedPreferences(Constants.PREFS_NAME, MODE_PRIVATE)
            val currentLanguageCode = remember {
                mutableStateOf(LocalizationManager.getCurrentLanguage(prefs).code)
            }
            LaunchedEffect(currentLanguageCode.value) {
                val language = currentLanguageCode.value
                // GPS/balance snapshots must not restart an in-flight language request.
                authRepository.getCurrentUser().distinctUntilChanged { before, after ->
                    before?.id == after?.id && before?.preferredLanguage == after?.preferredLanguage &&
                        before?.role == after?.role && before?.isBlocked == after?.isBlocked
                }.collectLatest { user ->
                    if (user?.role == UserRole.COURIER && !user.isBlocked && user.preferredLanguage != language) {
                        while (authRepository.getSavedUserId() == user.id) {
                            try { if (authRepository.setPreferredLanguage(language)) break }
                            catch (e: Exception) { if (e is CancellationException) throw e }
                            delay(30000)
                        }
                    }
                }
            }
            var nightMode by rememberSaveable { mutableStateOf(prefs.getBoolean("night_mode", false)) }
            val appVersionState by appVersionViewModel.state.collectAsState()

            ZaKiTaksometrTheme(
                darkTheme = nightMode,
                onDarkThemeChange = { enabled ->
                    nightMode = enabled
                    prefs.edit().putBoolean("night_mode", enabled).apply()
                }
            ) {
                com.zaki.taksometr.util.ProvideLanguage(currentLanguageCode.value) {
                    Surface(
                        // API 35+ enforces edge-to-edge, including on screens without Scaffold.
                        modifier = Modifier.fillMaxSize().safeDrawingPadding(),
                        color = MaterialTheme.colorScheme.background
                    ) {
                        if (appVersionState.updateRequired) {
                            UpdateRequiredScreen(config = appVersionState.config)
                        } else {
                            val navController = rememberNavController()
                            val startDestination = when {
                                !authRepository.isLoggedIn() -> Screen.Auth.route
                                authRepository.getSavedUserRole() == UserRole.ADMIN -> Screen.AdminPanel.route
                                else -> Screen.Home.route
                            }

                            NavGraph(
                                navController = navController,
                                startDestination = startDestination
                            )
                            val backStackEntry by navController.currentBackStackEntryAsState()
                            LaunchedEffect(requestedChat.value, backStackEntry?.destination?.route) {
                                val chatId = requestedChat.value
                                if (chatId != null && backStackEntry != null && authRepository.isLoggedIn() &&
                                    authRepository.getSavedUserRole() == UserRole.COURIER && backStackEntry?.destination?.route != Screen.Auth.route) {
                                    navController.navigate(Screen.CourierChats.createRoute(chatId)) { launchSingleTop = true }
                                    requestedChat.value = null
                                }
                            }
                            LaunchedEffect(topUpRequested.value, backStackEntry?.destination?.route) {
                                if (topUpRequested.value && backStackEntry != null && authRepository.isLoggedIn() &&
                                    authRepository.getSavedUserRole() == UserRole.COURIER &&
                                    backStackEntry?.destination?.route != Screen.Auth.route) {
                                    navController.navigate(Screen.BalanceTopUp.route) {
                                        if (backStackEntry?.destination?.route == Screen.BalanceTopUp.route) {
                                            popUpTo(Screen.BalanceTopUp.route) { inclusive = true }
                                        }
                                    }
                                    topUpRequested.value = false
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
