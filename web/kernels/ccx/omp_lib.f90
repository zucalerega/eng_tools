! OpenMP's own questions, answered for one thread: three of CalculiX's routines ask them.
module omp_lib
  implicit none
contains
  integer function omp_get_thread_num()
    omp_get_thread_num = 0
  end function
  integer function omp_get_max_threads()
    omp_get_max_threads = 1
  end function
  integer function omp_get_num_threads()
    omp_get_num_threads = 1
  end function
end module
