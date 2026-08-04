import AuthPage from "@/components/AuthPage"
import TodoApp from "@/components/TodoApp"
import { useAuth } from "@/lib/auth"

const Index = () => {
  const { user, loading } = useAuth()

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <p className="text-muted-foreground">Đang tải...</p>
      </div>
    )
  }

  if (!user) {
    return <AuthPage />
  }

  return (
    <div className="min-h-screen bg-background">
      <TodoApp />
    </div>
  )
}

export default Index
